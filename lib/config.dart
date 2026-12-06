/// The Race Night server (the Cloud Run URL). Pre-filled on the setup screen.
/// Build with `--dart-define=SERVER_URL=https://...` to point at another server.
const String defaultServerUrl = String.fromEnvironment(
  'SERVER_URL',
  defaultValue: 'https://race-night-ragpciseva-nw.a.run.app',
);
