import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:http/http.dart' as http;

import 'models.dart';

/// An HTTP error response from the server.
class ApiException implements Exception {
  ApiException(this.statusCode, this.message);

  final int statusCode;
  final String message;

  bool get isUnauthorized => statusCode == 401;
  bool get isConflict => statusCode == 409;

  /// 5xx responses (e.g. a Cloud Run cold start hiccup) are safe to retry for
  /// idempotent calls.
  bool get isServerError => statusCode >= 500;

  @override
  String toString() => message;
}

/// The request never got a response (offline, DNS, timeout, TLS...).
class NetworkException implements Exception {
  NetworkException(this.cause);
  final Object cause;

  @override
  String toString() => 'Cannot reach the server. Check the Wi-Fi / data.';
}

/// Normalises what the host types in the setup screen into a base URL with no
/// trailing slash and no `/api` suffix, e.g. `https://xyz.run.app`.
String normalizeBaseUrl(String input) {
  var url = input.trim();
  if (url.isEmpty) return url;
  if (!url.contains('://')) {
    final local =
        url.startsWith('localhost') ||
        url.startsWith('10.') ||
        url.startsWith('192.168.') ||
        url.startsWith('127.');
    url = '${local ? 'http' : 'https'}://$url';
  }
  while (url.endsWith('/')) {
    url = url.substring(0, url.length - 1);
  }
  if (url.endsWith('/api')) url = url.substring(0, url.length - 4);
  return url;
}

final Random _rng = Random.secure();

/// Random UUID v4, used as the idempotency key for `POST /api/bets`.
String newClientId() {
  final b = List<int>.generate(16, (_) => _rng.nextInt(256));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  final h = b.map((x) => x.toRadixString(16).padLeft(2, '0')).join();
  return '${h.substring(0, 8)}-${h.substring(8, 12)}-${h.substring(12, 16)}-'
      '${h.substring(16, 20)}-${h.substring(20)}';
}

/// Thin client for the Race Night server (docs/API.md).
class ApiClient {
  ApiClient({
    required String baseUrl,
    this.token,
    http.Client? httpClient,
    this.onUnauthorized,
    this.timeout = const Duration(seconds: 10),
  }) : baseUrl = normalizeBaseUrl(baseUrl),
       _http = httpClient ?? http.Client();

  final String baseUrl;
  String? token;
  final Duration timeout;

  /// Called whenever an authenticated call returns 401.
  void Function()? onUnauthorized;

  final http.Client _http;

  void close() => _http.close();

  Uri uri(String path, [Map<String, String>? query]) {
    final u = Uri.parse('$baseUrl/api$path');
    return query == null ? u : u.replace(queryParameters: query);
  }

  Future<dynamic> _send(
    String method,
    String path, {
    Object? body,
    Map<String, String>? query,
    bool auth = true,
  }) async {
    final request = http.Request(method, uri(path, query));
    request.headers['Accept'] = 'application/json';
    if (body != null) {
      request.headers['Content-Type'] = 'application/json';
      request.body = jsonEncode(body);
    }
    if (auth && token != null) {
      request.headers['Authorization'] = 'Bearer $token';
    }

    http.Response response;
    try {
      final streamed = await _http.send(request).timeout(timeout);
      response = await http.Response.fromStream(streamed).timeout(timeout);
    } on TimeoutException catch (e) {
      throw NetworkException(e);
    } on SocketException catch (e) {
      throw NetworkException(e);
    } on HandshakeException catch (e) {
      throw NetworkException(e);
    } on http.ClientException catch (e) {
      throw NetworkException(e);
    }

    dynamic decoded;
    if (response.body.isNotEmpty) {
      try {
        decoded = jsonDecode(utf8.decode(response.bodyBytes));
      } on FormatException {
        decoded = null;
      }
    }

    if (response.statusCode >= 200 && response.statusCode < 300) {
      return decoded;
    }

    final message = _errorMessage(decoded, response);
    if (response.statusCode == 401 && auth) {
      onUnauthorized?.call();
    }
    throw ApiException(response.statusCode, message);
  }

  static String _errorMessage(dynamic decoded, http.Response response) {
    if (decoded is Map) {
      for (final key in const ['error', 'message', 'detail']) {
        final v = decoded[key];
        if (v is String && v.isNotEmpty) return v;
        if (v is Map && v['message'] is String) return v['message'] as String;
      }
    }
    return switch (response.statusCode) {
      401 => 'Not logged in (401).',
      403 => 'Not allowed (403).',
      404 => 'Not found (404). Check the server address.',
      409 => 'Conflict (409): the night has moved on.',
      _ => 'Server error ${response.statusCode}.',
    };
  }

  // ---- Auth ----------------------------------------------------------------

  /// `POST /api/auth/login`. Returns the token and stores it on this client.
  Future<String> login(String password) async {
    final res = await _send(
      'POST',
      '/auth/login',
      body: {'password': password},
      auth: false,
    );
    final t = (res is Map) ? res['token'] : null;
    if (t is! String || t.isEmpty) {
      throw ApiException(500, 'Login response had no token.');
    }
    token = t;
    return t;
  }

  // ---- POS / admin ---------------------------------------------------------

  Future<AdminOverview> overview() async =>
      AdminOverview.fromJson(await _send('GET', '/admin/overview'));

  /// `POST /api/bets`. Not retried here: see [placeBetsWithRetry].
  Future<PlaceBetResult> placeBets({
    required String raceId,
    required int runner,
    required int count,
    required String clientId,
  }) async {
    final res = await _send(
      'POST',
      '/bets',
      body: {
        'raceId': raceId,
        'runner': runner,
        'count': count,
        'clientId': clientId,
      },
    );
    return PlaceBetResult.fromJson(res);
  }

  /// Places bets, retrying network failures and 5xx responses with the SAME
  /// [clientId] so the server never creates duplicate tickets.
  Future<PlaceBetResult> placeBetsWithRetry({
    required String raceId,
    required int runner,
    required int count,
    required String clientId,
    int attempts = 3,
    Duration initialDelay = const Duration(milliseconds: 600),
  }) async {
    var delay = initialDelay;
    for (var i = 1; ; i++) {
      try {
        return await placeBets(
          raceId: raceId,
          runner: runner,
          count: count,
          clientId: clientId,
        );
      } on NetworkException {
        if (i >= attempts) rethrow;
      } on ApiException catch (e) {
        if (!e.isServerError || i >= attempts) rethrow;
      }
      await Future<void>.delayed(delay);
      delay *= 2;
    }
  }

  /// `POST /api/bets/:id/void`.
  Future<void> voidBet(String id) =>
      _send('POST', '/bets/${Uri.encodeComponent(id)}/void');

  /// `GET /api/bets?raceId=..` (newest first).
  Future<List<Bet>> listBets(String raceId) async {
    final res = await _send('GET', '/bets', query: {'raceId': raceId});
    final list = (res is Map) ? res['bets'] : null;
    return list is List ? list.map(Bet.fromJson).toList() : const [];
  }

  /// `POST /api/control/advance` guarded by the phase we think we are in.
  Future<Phase> advance(Phase expect) async {
    final res = await _send(
      'POST',
      '/control/advance',
      body: {'expect': expect.name},
    );
    return Phase.parse(res is Map ? res['phase'] : null);
  }

  /// `POST /api/control/announce`: replay or stop the Virtual Host on the TV.
  Future<void> announce({required bool replay}) => _send(
    'POST',
    '/control/announce',
    body: {'action': replay ? 'replay' : 'stop'},
  );

  /// `POST /api/control/back` guarded by the phase we think we are in.
  Future<Phase> back(Phase expect) async {
    final res = await _send(
      'POST',
      '/control/back',
      body: {'expect': expect.name},
    );
    return Phase.parse(res is Map ? res['phase'] : null);
  }
}
