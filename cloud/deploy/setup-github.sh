#!/usr/bin/env bash
# One-time setup so the GitHub Actions "Release" workflow can deploy on merges to main.
# Safe to re-run. Needs gcloud (project owner) and gh (repo admin).
#   1. Google Cloud: a Workload Identity pool that trusts only this repo's main branch, and a
#      deploy service account (no keys are created or stored anywhere).
#   2. GitHub: the repo variables GCP_WIF_PROVIDER / GCP_DEPLOY_SA, and the APK signing key secrets.
#      The POS only accepts an update signed with the same key as the installed app, so pass the
#      keystore the current APK was signed with:
#        KEYSTORE=~/.android/debug.keystore KEYSTORE_PASSWORD=android KEY_ALIAS=androiddebugkey \
#          ./cloud/deploy/setup-github.sh
set -euo pipefail
PROJECT="${PROJECT:-race-night-app}"
REPO="${REPO:-Spiderbet/race_night_app}"
g() { gcloud --project "$PROJECT" --quiet "$@"; }
N=$(g projects describe "$PROJECT" --format='value(projectNumber)')
DEPLOY_SA="race-night-deploy@$PROJECT.iam.gserviceaccount.com"
POOL="projects/$N/locations/global/workloadIdentityPools/github"

echo "==> Workload Identity pool (GitHub, $REPO main only)"
g iam workload-identity-pools describe github --location=global >/dev/null 2>&1 || \
  g iam workload-identity-pools create github --location=global --display-name="GitHub Actions"
g iam workload-identity-pools providers describe github --location=global --workload-identity-pool=github >/dev/null 2>&1 || \
  g iam workload-identity-pools providers create-oidc github --location=global --workload-identity-pool=github \
    --display-name="GitHub" --issuer-uri="https://token.actions.githubusercontent.com" \
    --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref" \
    --attribute-condition="assertion.repository=='$REPO' && assertion.ref=='refs/heads/main'"

echo "==> Deploy service account"
g iam service-accounts describe "$DEPLOY_SA" >/dev/null 2>&1 || \
  g iam service-accounts create race-night-deploy --display-name="Race Night (GitHub deploy)"
for role in roles/run.admin roles/cloudbuild.builds.editor roles/storage.admin roles/artifactregistry.repoAdmin \
            roles/serviceusage.serviceUsageConsumer roles/logging.viewer; do
  g projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$DEPLOY_SA" --role="$role" --condition=None >/dev/null
done
for acct in race-night-run race-night-run-build; do
  g iam service-accounts add-iam-policy-binding "$acct@$PROJECT.iam.gserviceaccount.com" \
    --member="serviceAccount:$DEPLOY_SA" --role=roles/iam.serviceAccountUser >/dev/null
done
g iam service-accounts add-iam-policy-binding "$DEPLOY_SA" --role=roles/iam.workloadIdentityUser \
  --member="principalSet://iam.googleapis.com/$POOL/attribute.repository/$REPO" >/dev/null

echo "==> GitHub repo variables"
gh variable set GCP_WIF_PROVIDER --repo "$REPO" --body "$POOL/providers/github"
gh variable set GCP_DEPLOY_SA --repo "$REPO" --body "$DEPLOY_SA"

if [ -n "${KEYSTORE:-}" ]; then
  echo "==> GitHub secrets (APK signing key)"
  base64 -w0 "$KEYSTORE" | gh secret set ANDROID_KEYSTORE_B64 --repo "$REPO"
  printf '%s' "$KEYSTORE_PASSWORD" | gh secret set ANDROID_KEYSTORE_PASSWORD --repo "$REPO"
  printf '%s' "$KEY_ALIAS" | gh secret set ANDROID_KEY_ALIAS --repo "$REPO"
  printf '%s' "${KEY_PASSWORD:-$KEYSTORE_PASSWORD}" | gh secret set ANDROID_KEY_PASSWORD --repo "$REPO"
fi
echo "Done. Merges to main now test, deploy and publish the APK."
