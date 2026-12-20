/// The Race Night server address. Pre-filled on the setup screen.
/// Build with `--dart-define=SERVER_URL=https://...` to point at another server.
const String defaultServerUrl = String.fromEnvironment(
  'SERVER_URL',
  defaultValue: 'https://races.fordycechristmas.app',
);
