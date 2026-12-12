import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:race_night_app/api/api_client.dart';
import 'package:race_night_app/api/models.dart';
import 'package:race_night_app/api/money.dart';
import 'package:race_night_app/app_controller.dart';
import 'package:race_night_app/main.dart';
import 'package:race_night_app/printing/ticket_printer.dart';
import 'package:race_night_app/ui/widgets/runner_grid.dart';
import 'package:race_night_app/ui/widgets/saddle_cloth.dart';

// ----------------------------------------------------------------- fixtures

const _names = [
  'Rudolph Rocket',
  'Blitzen Bolt',
  'Snowball Express',
  'Comet Tail',
  'Sleigh Bells',
  'Tinsel Turbo',
  'Mince Pie Dash',
  'Jingle Jet',
];

Map<String, dynamic> displayStateJson({
  String phase = 'betting',
  bool withRace = true,
}) =>
    {
      'serverTime': 1766700000000,
      'night': {
        'title': 'Christmas Race Night',
        'theme': 'christmas',
        'stake': 100,
        'charityPct': 10,
        'roundTo': 100,
      },
      'phase': phase,
      'race': withRace
          ? {
              'id': 'race-2',
              'order': 2,
              'name': 'The Mistletoe Stakes',
              'runners': [
                for (var i = 0; i < 8; i++)
                  {
                    'number': i + 1,
                    'name': _names[i],
                    'tickets': i,
                    'pays': phase == 'betting' ? null : (i == 0 ? null : 1000 ~/ i),
                  }
              ],
              'tickets': 28,
              'newMoney': 2800,
              'carryIn': 450,
              'charity': 280,
              'net': 2970,
              'video': null,
              'startedAt': null,
              'result': null,
              'settlement': null,
            }
          : null,
      'totalRaces': 6,
      'races': [
        {'id': 'race-1', 'order': 1, 'name': 'Opener', 'status': 'done', 'winner': 3},
        {'id': 'race-2', 'order': 2, 'name': 'The Mistletoe Stakes', 'status': 'active', 'winner': null},
        {'id': 'race-3', 'order': 3, 'name': 'Third', 'status': 'pending', 'winner': null},
      ],
      'rollover': 450,
      'totals': {'tickets': 60, 'newMoney': 6000, 'charity': 600, 'paidOut': 2000},
    };

Map<String, dynamic> overviewJson({String phase = 'betting'}) => {
      'config': {'title': 'Christmas Race Night', 'theme': 'christmas', 'stake': 100, 'charityPct': 10, 'roundTo': 100},
      'phase': phase,
      'currentRaceId': 'race-2',
      'races': [
        {
          'id': 'race-2',
          'order': 2,
          'name': 'The Mistletoe Stakes',
          'status': 'active',
          'tickets': 28,
          'units': {'1': 0, '2': 1, '8': 7},
        }
      ],
      'state': displayStateJson(phase: phase),
    };

Map<String, dynamic> betJson(int ticketNo, {int runner = 3}) => {
      'id': 'bet-$ticketNo',
      'ticketNo': ticketNo,
      'raceId': 'race-2',
      'runner': runner,
      'stake': 100,
      'createdAt': '2026-12-25T20:15:00Z',
      'voided': false,
    };

http.Response jsonResponse(Object body, [int status = 200]) => http.Response(
      jsonEncode(body),
      status,
      headers: {'content-type': 'application/json; charset=utf-8'},
    );

/// Records tickets instead of talking to a Senraise printer.
class FakePrinter extends TicketPrinter {
  final printed = <TicketData>[];

  @override
  Future<bool> printTickets(List<TicketData> tickets, {bool remember = true}) async {
    if (remember) lastPrinted = tickets;
    printed.addAll(tickets);
    return true;
  }
}

// -------------------------------------------------------------------- tests

void main() {
  group('formatPence', () {
    test('whole pounds have no pence', () {
      expect(formatPence(1200), '£12');
      expect(formatPence(0), '£0');
      expect(formatPence(100), '£1');
    });
    test('part pounds show two decimals', () {
      expect(formatPence(1250), '£12.50');
      expect(formatPence(1205), '£12.05');
      expect(formatPence(5), '£0.05');
    });
    test('forcePence and negatives', () {
      expect(formatPence(100, forcePence: true), '£1.00');
      expect(formatPence(-250), '-£2.50');
    });
  });

  group('helpers', () {
    test('normalizeBaseUrl', () {
      expect(normalizeBaseUrl(' https://xyz.run.app/ '), 'https://xyz.run.app');
      expect(normalizeBaseUrl('xyz.run.app/api/'), 'https://xyz.run.app');
      expect(normalizeBaseUrl('192.168.1.5:8080'), 'http://192.168.1.5:8080');
    });
    test('newClientId is a unique v4 uuid', () {
      final a = newClientId();
      final b = newClientId();
      expect(a, matches(RegExp(r'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')));
      expect(a, isNot(b));
    });
    test('phase labels', () {
      expect(Phase.betting.nextStepLabel, 'Close betting & reveal');
      expect(Phase.finale.canAdvance, isFalse);
      expect(Phase.welcome.canGoBack, isFalse);
      expect(Phase.result.canGoBack, isTrue);
      expect(Phase.parse('nonsense'), Phase.welcome);
    });
  });

  group('model parsing', () {
    test('AdminOverview', () {
      final ov = AdminOverview.fromJson(overviewJson());
      expect(ov.phase, Phase.betting);
      expect(ov.currentRaceId, 'race-2');
      expect(ov.stake, 100);
      expect(ov.races.single.units[8], 7);
      final race = ov.race!;
      expect(race.order, 2);
      expect(race.runners, hasLength(8));
      expect(race.runners.first.name, 'Rudolph Rocket');
      expect(race.runners.first.pays, isNull);
      expect(race.carryIn, 450);
      expect(ov.state.totals.paidOut, 2000);
      expect(ov.state.nextPendingRace!.id, 'race-3');
    });

    test('DisplayState in result with settlement', () {
      final j = displayStateJson(phase: 'result');
      (j['race'] as Map)['result'] = [5, 2, 1];
      (j['race'] as Map)['settlement'] = {
        'carryIn': 450, 'net': 2970, 'charity': 280, 'winner': 5,
        'paidRunner': 5, 'paidPlace': 1, 'perTicket': 700,
        'winningTickets': 4, 'paid': 2800, 'carryOut': 170, 'final': false,
      };
      final s = DisplayState.fromJson(j);
      expect(s.phase, Phase.result);
      expect(s.race!.result, [5, 2, 1]);
      expect(s.race!.settlement!.perTicket, 700);
      expect(s.race!.runners[2].pays, 500);
    });

    test('welcome state without race', () {
      final s = DisplayState.fromJson(displayStateJson(phase: 'welcome', withRace: false));
      expect(s.race, isNull);
      expect(s.rollover, 450);
    });

    test('PlaceBetResult and Bet dates', () {
      final r = PlaceBetResult.fromJson({
        'tickets': [betJson(41), betJson(42)],
        'race': {'id': 'race-2', 'order': 2, 'name': 'The Mistletoe Stakes'},
        'runner': {'number': 3, 'name': 'Snowball Express'},
      });
      expect(r.tickets.map((b) => b.ticketNo), [41, 42]);
      expect(r.runnerName, 'Snowball Express');
      expect(r.tickets.first.createdAt.toUtc(), DateTime.utc(2026, 12, 25, 20, 15));
      final epoch = Bet.fromJson({...betJson(1), 'createdAt': 1766693700000});
      expect(epoch.createdAt.millisecondsSinceEpoch, 1766693700000);
    });
  });

  group('ApiClient', () {
    test('placeBetsWithRetry re-sends the same clientId', () async {
      final seen = <String>[];
      var calls = 0;
      final client = ApiClient(
        baseUrl: 'https://pos.test',
        token: 'tok',
        httpClient: MockClient((req) async {
          expect(req.url.toString(), 'https://pos.test/api/bets');
          expect(req.headers['Authorization'], 'Bearer tok');
          final body = jsonDecode(req.body) as Map;
          seen.add(body['clientId'] as String);
          calls++;
          if (calls == 1) throw http.ClientException('connection reset');
          if (calls == 2) return http.Response('busy', 503);
          return jsonResponse({
            'tickets': [betJson(7)],
            'race': {'id': 'race-2', 'order': 2, 'name': 'X'},
            'runner': {'number': 3, 'name': 'Y'},
          });
        }),
      );
      final r = await client.placeBetsWithRetry(
        raceId: 'race-2',
        runner: 3,
        count: 1,
        clientId: 'abc',
        initialDelay: Duration.zero,
      );
      expect(r.tickets.single.ticketNo, 7);
      expect(seen, ['abc', 'abc', 'abc']);
    });

    test('409 is not retried; 401 calls onUnauthorized', () async {
      var unauthorized = 0;
      var calls = 0;
      final client = ApiClient(
        baseUrl: 'https://pos.test',
        token: 'tok',
        onUnauthorized: () => unauthorized++,
        httpClient: MockClient((req) async {
          calls++;
          if (req.url.path == '/api/bets') {
            return jsonResponse({'error': 'betting closed'}, 409);
          }
          return jsonResponse({'error': 'unauthorized'}, 401);
        }),
      );
      await expectLater(
        client.placeBetsWithRetry(raceId: 'r', runner: 1, count: 1, clientId: 'c'),
        throwsA(isA<ApiException>()
            .having((e) => e.isConflict, 'isConflict', isTrue)
            .having((e) => e.message, 'message', 'betting closed')),
      );
      expect(calls, 1);
      await expectLater(client.overview(), throwsA(isA<ApiException>()));
      expect(unauthorized, 1);
    });

    test('advance sends expect', () async {
      final client = ApiClient(
        baseUrl: 'https://pos.test',
        token: 'tok',
        httpClient: MockClient((req) async {
          expect(req.url.path, '/api/control/advance');
          expect(jsonDecode(req.body), {'expect': 'betting'});
          return jsonResponse({'phase': 'closed'});
        }),
      );
      expect(await client.advance(Phase.betting), Phase.closed);
    });
  });

  test('ticket layout', () {
    final ops = buildTicketLayout(TicketData(
      raceOrder: 2,
      raceName: 'The Mistletoe Stakes',
      runnerNumber: 5,
      runnerName: 'Sleigh Bells',
      stake: 100,
      ticketNo: 42,
      createdAt: DateTime(2026, 12, 25, 20, 15),
    ));
    expect(ops.first, isA<AlignOp>());
    expect(ops[1], isA<LogoOp>());
    final text = ops.whereType<TextOp>().map((o) => o.text).join();
    expect(text, contains('RACE 2'));
    expect(text, contains('The Mistletoe Stakes'));
    expect(text, contains('#5 Sleigh Bells'));
    expect(text, contains('£1.00 to WIN'));
    expect(text, contains('Ticket 42'));
    expect(text, contains('25 Dec 2026'));
    expect(text, contains('Keep this ticket.'));
    expect(text, contains('Winners paid on presentation.'));
    expect(text, isNot(contains('REPRINT')));
  });

  group('SaddleCloth', () {
    test('trap colours follow the API table', () {
      expect(SaddleSpec.of(1).jacket, const Color(0xFFE10600));
      expect(SaddleSpec.of(6).pattern, SaddlePattern.verticalStripes);
      expect(SaddleSpec.of(7).numeral, const Color(0xFFE10600));
      expect(SaddleSpec.of(8).pattern, SaddlePattern.halvedYellowBlack);
      expect(SaddleSpec.of(8).numeral, const Color(0xFFFFFFFF));
    });

    testWidgets('RunnerGrid renders 8 tappable tiles', (tester) async {
      final runners = AdminOverview.fromJson(overviewJson()).race!.runners;
      final tapped = <int>[];
      await tester.pumpWidget(MaterialApp(
        home: Scaffold(
          body: SizedBox(
            width: 360,
            height: 480,
            child: RunnerGrid(runners: runners, columns: 2, onTap: (r) => tapped.add(r.number)),
          ),
        ),
      ));
      expect(find.byType(SaddleCloth), findsNWidgets(8));
      expect(find.text('Jingle Jet'), findsOneWidget);
      await tester.tap(find.text('Comet Tail'));
      expect(tapped, [4]);
      expect(tester.takeException(), isNull);
    });

    testWidgets('ticket counts only show when asked', (tester) async {
      final runners = AdminOverview.fromJson(overviewJson()).race!.runners;
      Widget grid(bool show) => MaterialApp(
            home: Scaffold(
              body: SizedBox(
                width: 360,
                height: 480,
                child: RunnerGrid(runners: runners, columns: 2, showTickets: show),
              ),
            ),
          );
      await tester.pumpWidget(grid(false));
      expect(find.textContaining('TKT'), findsNothing);
      await tester.pumpWidget(grid(true));
      expect(find.textContaining('TKT'), findsWidgets);
    });

    testWidgets('disabled grid ignores taps', (tester) async {
      final runners = AdminOverview.fromJson(overviewJson()).race!.runners;
      final tapped = <int>[];
      await tester.pumpWidget(MaterialApp(
        home: RunnerGrid(
            runners: runners, columns: 4, enabled: false, onTap: (r) => tapped.add(r.number)),
      ));
      await tester.tap(find.text('Comet Tail'));
      expect(tapped, isEmpty);
    });
  });

  group('app flow', () {
    late List<http.Request> requests;
    late String phase;
    late FakePrinter printer;

    AppController makeController() {
      requests = [];
      phase = 'betting';
      printer = FakePrinter();
      return AppController(
        printer: printer,
        httpClient: MockClient((req) async {
          requests.add(req);
          switch (req.url.path) {
            case '/api/auth/login':
              final pw = (jsonDecode(req.body) as Map)['password'];
              return pw == 'secret'
                  ? jsonResponse({'token': 'tok-1'})
                  : jsonResponse({'error': 'bad password'}, 401);
            case '/api/admin/overview':
              return jsonResponse(overviewJson(phase: phase));
            case '/api/bets':
              final body = jsonDecode(req.body) as Map;
              final count = body['count'] as int;
              return jsonResponse({
                'tickets': [for (var i = 0; i < count; i++) betJson(100 + i, runner: body['runner'] as int)],
                'race': {'id': 'race-2', 'order': 2, 'name': 'The Mistletoe Stakes'},
                'runner': {'number': body['runner'], 'name': _names[(body['runner'] as int) - 1]},
              });
            case final p when p.endsWith('/void'):
              return jsonResponse({'ok': true});
            case '/api/control/advance':
              phase = 'closed';
              return jsonResponse({'phase': 'closed'});
          }
          return jsonResponse({'error': 'not found'}, 404);
        }),
      );
    }

    Future<void> pumpApp(WidgetTester tester, AppController c, Size size) async {
      tester.view.physicalSize = size;
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      await c.init();
      await tester.pumpWidget(RaceNightApp(controller: c));
      await tester.pump();
    }

    Future<void> unmount(WidgetTester tester) async {
      await tester.pumpWidget(const SizedBox());
      await tester.pump(const Duration(seconds: 10));
    }

    testWidgets('login, sell 2 tickets, print, close betting', (tester) async {
      SharedPreferences.setMockInitialValues({});
      final c = makeController();
      await pumpApp(tester, c, const Size(400, 800));

      expect(find.text('POS SETUP'), findsOneWidget);
      await tester.enterText(find.byType(TextField).at(0), 'pos.test');
      await tester.enterText(find.byType(TextField).at(1), 'secret');
      await tester.tap(find.text('CONNECT'));
      await tester.pump();
      await tester.pump();
      await tester.pump();

      expect(c.isLoggedIn, isTrue);
      expect(c.session.baseUrl, 'https://pos.test');
      final prefs = await SharedPreferences.getInstance();
      expect(prefs.getString('race_night.token'), 'tok-1');

      expect(find.text('The Mistletoe Stakes'), findsOneWidget);
      expect(find.text('BETTING OPEN'), findsOneWidget);
      expect(find.byType(SaddleCloth), findsNWidgets(8));
      expect(find.text('£29.70'), findsOneWidget); // pool (net)
      expect(find.text('£4.50'), findsOneWidget); // rollover

      // Quantity 2, then sell on runner 3.
      await tester.tap(find.byIcon(Icons.add));
      await tester.pump();
      expect(find.textContaining('TAKE £2', findRichText: true), findsOneWidget);
      await tester.tap(find.text('Snowball Express'));
      await tester.pump();
      await tester.pump();

      final bet = requests.lastWhere((r) => r.url.path == '/api/bets');
      final body = jsonDecode(bet.body) as Map;
      expect(body['raceId'], 'race-2');
      expect(body['runner'], 3);
      expect(body['count'], 2);
      expect(body['clientId'], isA<String>());
      expect(bet.headers['Authorization'], 'Bearer tok-1');

      expect(printer.printed.map((t) => t.ticketNo), [100, 101]);
      expect(printer.printed.first.runnerName, 'Snowball Express');
      expect(find.textContaining('SOLD 2 x #3'), findsOneWidget);
      expect(find.text('VOID'), findsOneWidget);
      // Quantity resets to 1 after the sale.
      expect(find.textContaining('TAKE £1', findRichText: true), findsOneWidget);

      // Void from the snackbar voids every ticket of that sale.
      await tester.pump(const Duration(milliseconds: 500)); // snackbar slides in
      await tester.tap(find.text('VOID'));
      await tester.pump();
      await tester.pump();
      expect(
          requests.where((r) => r.url.path.endsWith('/void')).map((r) => r.url.path),
          ['/api/bets/bet-100/void', '/api/bets/bet-101/void']);
      await tester.pump(const Duration(seconds: 1));
      expect(find.textContaining('Voided 2 tickets'), findsOneWidget);

      // Close betting asks for confirmation first.
      await tester.tap(find.text('CLOSE BETTING & REVEAL'));
      await tester.pumpAndSettle(const Duration(milliseconds: 100));
      expect(find.text('Close betting?'), findsOneWidget);
      await tester.tap(find.text('CLOSE BETTING'));
      await tester.pump();
      await tester.pump();
      await tester.pump();
      final adv = requests.lastWhere((r) => r.url.path == '/api/control/advance');
      expect(jsonDecode(adv.body), {'expect': 'betting'});
      expect(find.text('BETTING CLOSED'), findsOneWidget);
      expect(find.text('START RACE'), findsOneWidget);

      await unmount(tester);
    });

    testWidgets('landscape and small portrait layouts do not overflow', (tester) async {
      SharedPreferences.setMockInitialValues({
        'race_night.base_url': 'https://pos.test',
        'race_night.token': 'tok-1',
      });
      for (final size in const [Size(800, 400), Size(360, 640), Size(320, 460)]) {
        final c = makeController();
        await pumpApp(tester, c, size);
        await tester.pump();
        expect(find.byType(SaddleCloth), findsNWidgets(8), reason: '$size');
        expect(tester.takeException(), isNull, reason: '$size');
        await unmount(tester);
      }
    });

    testWidgets('401 while polling returns to setup', (tester) async {
      SharedPreferences.setMockInitialValues({
        'race_night.base_url': 'https://pos.test',
        'race_night.token': 'old',
      });
      final c = AppController(
        printer: FakePrinter(),
        httpClient: MockClient((req) async => jsonResponse({'error': 'expired'}, 401)),
      );
      await pumpApp(tester, c, const Size(400, 800));
      await tester.pump();
      await tester.pump();
      expect(c.isLoggedIn, isFalse);
      expect(find.text('POS SETUP'), findsOneWidget);
      expect(find.textContaining('expired'), findsOneWidget);
      final field = tester.widget<TextField>(find.byType(TextField).first);
      expect(field.controller!.text, 'https://pos.test');
      await unmount(tester);
    });
  });

}
