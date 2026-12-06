import 'package:shared_preferences/shared_preferences.dart';

/// Server URL + login token, persisted across app restarts.
class Session {
  const Session({required this.baseUrl, this.token});

  final String baseUrl;
  final String? token;

  bool get isLoggedIn =>
      baseUrl.isNotEmpty && token != null && token!.isNotEmpty;
}

class SessionStore {
  static const _kBaseUrl = 'race_night.base_url';
  static const _kToken = 'race_night.token';

  Future<Session> load() async {
    final prefs = await SharedPreferences.getInstance();
    return Session(
      baseUrl: prefs.getString(_kBaseUrl) ?? '',
      token: prefs.getString(_kToken),
    );
  }

  Future<void> save(Session session) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_kBaseUrl, session.baseUrl);
    if (session.token == null) {
      await prefs.remove(_kToken);
    } else {
      await prefs.setString(_kToken, session.token!);
    }
  }

  /// Forgets the token but keeps the URL so the host only re-types the password.
  Future<void> clearToken() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_kToken);
  }
}
