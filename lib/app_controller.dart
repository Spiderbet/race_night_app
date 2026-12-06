import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

import 'api/api_client.dart';
import 'api/session_store.dart';
import 'printing/ticket_printer.dart';

/// App-wide state: who we are logged in as and the shared printer.
class AppController extends ChangeNotifier {
  AppController({
    SessionStore? store,
    this._httpClient,
    TicketPrinter? printer,
  })  : _store = store ?? SessionStore(),
        printer = printer ?? TicketPrinter();

  final SessionStore _store;
  final http.Client? _httpClient;
  final TicketPrinter printer;

  bool _loading = true;
  Session _session = const Session(baseUrl: '');
  ApiClient? _api;
  String? _notice;

  bool get loading => _loading;
  Session get session => _session;
  bool get isLoggedIn => _session.isLoggedIn && _api != null;

  /// Authenticated client; only valid while [isLoggedIn].
  ApiClient get api => _api!;

  /// Message for the setup screen (e.g. "session expired").
  String? get notice => _notice;

  Future<void> init() async {
    try {
      _session = await _store.load();
    } catch (_) {
      _session = const Session(baseUrl: '');
    }
    if (_session.isLoggedIn) _api = _makeClient(_session);
    _loading = false;
    notifyListeners();
  }

  ApiClient _makeClient(Session s) => ApiClient(
        baseUrl: s.baseUrl,
        token: s.token,
        httpClient: _httpClient,
        onUnauthorized: _onUnauthorized,
      );

  /// Logs in and persists URL + token. Throws [ApiException] /
  /// [NetworkException] on failure.
  Future<void> login(String baseUrl, String password) async {
    final url = normalizeBaseUrl(baseUrl);
    final client = ApiClient(baseUrl: url, httpClient: _httpClient);
    final token = await client.login(password);
    _session = Session(baseUrl: url, token: token);
    await _store.save(_session);
    _api = _makeClient(_session);
    _notice = null;
    notifyListeners();
  }

  Future<void> signOut({String? notice}) async {
    if (!_session.isLoggedIn && _api == null) return;
    _api = null;
    _session = Session(baseUrl: _session.baseUrl);
    _notice = notice;
    notifyListeners();
    await _store.clearToken();
  }

  void _onUnauthorized() {
    signOut(notice: 'Your login has expired. Enter the admin password again.');
  }
}
