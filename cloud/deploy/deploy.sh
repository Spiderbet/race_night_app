#!/usr/bin/env bash
# Deploys Race Night to Google Cloud. Safe to re-run.
#   ./deploy/deploy.sh                 (uses defaults below)
#   ADMIN_PASSWORD='my pass' ./deploy/deploy.sh   (sets/rotates the admin password)
#   DEPLOY_ONLY=1 ./deploy/deploy.sh   (skips the one-time project setup: used by GitHub Actions)
set -euo pipefail

PROJECT="${PROJECT:-race-night-app}"
REGION="${REGION:-europe-west2}"         # where the data lives (bucket, Firestore): unchanged
# Where the service runs. Belgium, not London: Cloud Run can only attach a custom domain in
# some regions, and europe-west2 is not one of them.
RUN_REGION="${RUN_REGION:-europe-west1}"
DOMAIN="${DOMAIN-races.fordycechristmas.app}"   # DOMAIN= ./deploy.sh skips the custom domain
SERVICE="${SERVICE:-race-night}"
BUCKET="${BUCKET:-${PROJECT}-race-videos}"
SA_NAME="${SA_NAME:-race-night-run}"
SA="${SA_NAME}@${PROJECT}.iam.gserviceaccount.com"
BUILD_SA="${SA_NAME}-build@${PROJECT}.iam.gserviceaccount.com"
cd "$(dirname "$0")/.."

g() { gcloud --project "$PROJECT" --quiet "$@"; }

if [ -z "${DEPLOY_ONLY:-}" ]; then
echo "==> Enabling APIs"
g services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com \
  secretmanager.googleapis.com firestore.googleapis.com storage.googleapis.com iamcredentials.googleapis.com

echo "==> Firestore (uses the existing (default) database, collections prefixed rn_)"
g firestore databases describe --database='(default)' >/dev/null 2>&1 || \
  g firestore databases create --database='(default)' --location="$REGION" --type=firestore-native

echo "==> Runtime service account"
g iam service-accounts describe "$SA" >/dev/null 2>&1 || \
  g iam service-accounts create "$SA_NAME" --display-name="Race Night (Cloud Run)"
g projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$SA" --role=roles/datastore.user --condition=None >/dev/null
# Lets the service sign upload/playback URLs for the video bucket.
g iam service-accounts add-iam-policy-binding "$SA" --member="serviceAccount:$SA" --role=roles/iam.serviceAccountTokenCreator >/dev/null

echo "==> Build service account (Cloud Build)"
g iam service-accounts describe "$BUILD_SA" >/dev/null 2>&1 || \
  g iam service-accounts create "${SA_NAME}-build" --display-name="Race Night (Cloud Build)"
for role in roles/run.builder roles/logging.logWriter; do
  g projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$BUILD_SA" --role="$role" --condition=None >/dev/null
done
# The deployer must be allowed to act as both accounts.
for acct in "$BUILD_SA" "$SA"; do
  g iam service-accounts add-iam-policy-binding "$acct" --member="user:$(gcloud config get-value account 2>/dev/null)" --role=roles/iam.serviceAccountUser >/dev/null 2>&1 || true
done

echo "==> Video bucket gs://$BUCKET"
g storage buckets describe "gs://$BUCKET" >/dev/null 2>&1 || \
  g storage buckets create "gs://$BUCKET" --location="$REGION" --uniform-bucket-level-access --public-access-prevention
cat > /tmp/rn-cors.json <<'JSON'
[{"origin": ["*"], "method": ["GET", "HEAD", "PUT"], "responseHeader": ["Content-Type", "Content-Range", "Range", "Accept-Ranges"], "maxAgeSeconds": 3600}]
JSON
g storage buckets update "gs://$BUCKET" --cors-file=/tmp/rn-cors.json >/dev/null
g storage buckets add-iam-policy-binding "gs://$BUCKET" --member="serviceAccount:$SA" --role=roles/storage.objectAdmin >/dev/null

echo "==> Secrets"
secret() { # name value-if-new
  if ! g secrets describe "$1" >/dev/null 2>&1; then
    g secrets create "$1" --replication-policy=automatic >/dev/null
    printf '%s' "$2" | g secrets versions add "$1" --data-file=- >/dev/null
    echo "    created $1"
  fi
  g secrets add-iam-policy-binding "$1" --member="serviceAccount:$SA" --role=roles/secretmanager.secretAccessor >/dev/null
}
secret rn-session-secret "$(openssl rand -hex 32)"
if [ -n "${ADMIN_PASSWORD:-}" ]; then
  g secrets describe rn-admin-password >/dev/null 2>&1 && printf '%s' "$ADMIN_PASSWORD" | g secrets versions add rn-admin-password --data-file=- >/dev/null
fi
secret rn-admin-password "${ADMIN_PASSWORD:-$(openssl rand -base64 18 | tr -dc 'a-zA-Z0-9' | head -c 14)}"

fi

echo "==> Building and deploying Cloud Run service (scales to zero)"
g run deploy "$SERVICE" --source . --region "$RUN_REGION" \
  --service-account "$SA" \
  --build-service-account "projects/$PROJECT/serviceAccounts/$BUILD_SA" \
  --allow-unauthenticated --no-invoker-iam-check \
  --min-instances 0 --max-instances 1 \
  --concurrency 250 --cpu 1 --memory 512Mi --timeout 3600 \
  --set-env-vars "VIDEO_BUCKET=$BUCKET,FIRESTORE_PREFIX=rn_" \
  --set-secrets "ADMIN_PASSWORD=rn-admin-password:latest,SESSION_SECRET=rn-session-secret:latest"

URL=$(g run services describe "$SERVICE" --region "$RUN_REGION" --format='value(status.url)')

if [ -z "${DEPLOY_ONLY:-}" ] && [ -n "$DOMAIN" ]; then
  echo "==> Custom domain $DOMAIN"
  if g beta run domain-mappings describe --domain "$DOMAIN" --region "$RUN_REGION" >/dev/null 2>&1; then
    echo "    already mapped"
  elif ! g beta run domain-mappings create --service "$SERVICE" --domain "$DOMAIN" --region "$RUN_REGION"; then
    echo "    !! Could not map $DOMAIN. If it says the domain is not verified, run:"
    echo "         gcloud domains verify ${DOMAIN#*.}"
    echo "       with the Google account that owns the domain, then run this script again."
  fi
  # The DNS record: only this one name is touched.
  PARENT="${DOMAIN#*.}"
  g services enable dns.googleapis.com >/dev/null 2>&1 || true
  ZONE=$(g dns managed-zones list --filter="dnsName=$PARENT." --format='value(name)' 2>/dev/null | head -n1 || true)
  if [ -n "$ZONE" ]; then
    if g dns record-sets describe "$DOMAIN." --zone "$ZONE" --type CNAME >/dev/null 2>&1; then
      echo "    DNS record already there"
    else
      g dns record-sets create "$DOMAIN." --zone "$ZONE" --type CNAME --ttl 300 --rrdatas ghs.googlehosted.com. && echo "    DNS record created in zone $ZONE"
    fi
  else
    echo "    !! No Cloud DNS zone for $PARENT in this project. Wherever its DNS is hosted, add:"
    echo "         ${DOMAIN%%.*}   CNAME   ghs.googlehosted.com."
  fi
  echo "    Google now issues the HTTPS certificate: 15 minutes to an hour the first time."
  echo "    Until then https://$DOMAIN will not load; the Direct address below works straight away."
fi

# The service used to run in $REGION. Two copies sharing one set of data must never both be used.
if [ -z "${DEPLOY_ONLY:-}" ] && [ "$RUN_REGION" != "$REGION" ] && g run services describe "$SERVICE" --region "$REGION" >/dev/null 2>&1; then
  echo
  echo "!! The old copy in $REGION is still running. Do NOT use its address any more."
  echo "   Once the new address works, remove it with:"
  echo "     gcloud run services delete $SERVICE --region $REGION --project $PROJECT"
fi
SITE="$URL"; [ -n "$DOMAIN" ] && SITE="https://$DOMAIN"
echo
echo "Race Night is live:"
echo "  TV display : $SITE/display"
echo "  Admin      : $SITE/admin"
echo "  POS server : $SITE   (type this on the POS setup screen)"
echo "  Direct     : $URL"
echo "Admin password: gcloud secrets versions access latest --secret=rn-admin-password --project $PROJECT"
