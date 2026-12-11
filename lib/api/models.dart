// Models mirroring docs/API.md. All money values are integer pence.
//
// Parsing is deliberately forgiving (missing/mistyped fields fall back to
// sensible defaults) so a slightly different server build never crashes the
// till in the middle of the night.

/// Night-wide phase. See "Phase" in docs/API.md.
enum Phase {
  welcome,
  betting,
  closed,
  racing,
  result,
  finale;

  static Phase parse(Object? value) {
    for (final p in Phase.values) {
      if (p.name == value) return p;
    }
    return Phase.welcome;
  }

  /// Short uppercase label for the phase badge.
  String get label => switch (this) {
    Phase.welcome => 'WELCOME',
    Phase.betting => 'BETTING OPEN',
    Phase.closed => 'BETTING CLOSED',
    Phase.racing => 'RACING',
    Phase.result => 'RESULT',
    Phase.finale => 'FINALE',
  };

  /// Label for the big "next step" control button.
  String get nextStepLabel => switch (this) {
    Phase.welcome => 'Start race night',
    Phase.betting => 'Close betting & reveal',
    Phase.closed => 'Start race',
    Phase.racing => 'Show result',
    Phase.result => 'Next race',
    Phase.finale => 'Night complete',
  };

  bool get canAdvance => this != Phase.finale;

  /// `/api/control/back` only undoes closed, racing and result.
  bool get canGoBack =>
      this == Phase.closed || this == Phase.racing || this == Phase.result;
}

int _int(Object? v, [int fallback = 0]) {
  if (v is int) return v;
  if (v is num) return v.toInt();
  if (v is String) {
    return int.tryParse(v) ?? num.tryParse(v)?.toInt() ?? fallback;
  }
  return fallback;
}

int? _intOrNull(Object? v) => v == null ? null : _int(v);

String _str(Object? v, [String fallback = '']) =>
    v == null ? fallback : v.toString();

Map<String, dynamic> _map(Object? v) =>
    v is Map ? v.cast<String, dynamic>() : const <String, dynamic>{};

List<dynamic> _list(Object? v) => v is List ? v : const [];

DateTime? _date(Object? v) {
  if (v == null) return null;
  if (v is num) return DateTime.fromMillisecondsSinceEpoch(v.toInt());
  if (v is String) {
    final asInt = int.tryParse(v);
    if (asInt != null) return DateTime.fromMillisecondsSinceEpoch(asInt);
    return DateTime.tryParse(v)?.toLocal();
  }
  return null;
}

class NightConfig {
  const NightConfig({
    this.title = 'Race Night',
    this.theme = 'classic',
    this.stake = 100,
    this.charityPct = 0,
    this.roundTo = 100,
  });

  final String title;
  final String theme;

  /// Pence per ticket.
  final int stake;
  final int charityPct;
  final int roundTo;

  factory NightConfig.fromJson(Object? json) {
    final j = _map(json);
    return NightConfig(
      title: _str(j['title'], 'Race Night'),
      theme: _str(j['theme'], 'classic'),
      stake: _int(j['stake'], 100),
      charityPct: _int(j['charityPct']),
      roundTo: _int(j['roundTo'], 100),
    );
  }
}

class RunnerState {
  const RunnerState({
    required this.number,
    required this.name,
    this.tickets = 0,
    this.pays,
  });

  final int number;
  final String name;
  final int tickets;

  /// Per-ticket "would pay" in pence; only from `closed` on, null when the
  /// runner has no tickets.
  final int? pays;

  factory RunnerState.fromJson(Object? json) {
    final j = _map(json);
    return RunnerState(
      number: _int(j['number']),
      name: _str(j['name']),
      tickets: _int(j['tickets']),
      pays: _intOrNull(j['pays']),
    );
  }
}

class RaceVideo {
  const RaceVideo({required this.url, required this.durationSec});
  final String url;
  final num durationSec;

  static RaceVideo? fromJson(Object? json) {
    if (json is! Map) return null;
    final j = _map(json);
    return RaceVideo(
      url: _str(j['url']),
      durationSec: (j['durationSec'] is num) ? j['durationSec'] as num : 0,
    );
  }
}

class Settlement {
  const Settlement({
    required this.carryIn,
    required this.net,
    required this.charity,
    required this.winner,
    this.paidRunner,
    this.paidPlace,
    required this.perTicket,
    required this.winningTickets,
    required this.paid,
    required this.carryOut,
    required this.isFinal,
  });

  final int carryIn;
  final int net;
  final int charity;
  final int winner;
  final int? paidRunner;
  final int? paidPlace;
  final int perTicket;
  final int winningTickets;
  final int paid;
  final int carryOut;
  final bool isFinal;

  static Settlement? fromJson(Object? json) {
    if (json is! Map) return null;
    final j = _map(json);
    return Settlement(
      carryIn: _int(j['carryIn']),
      net: _int(j['net']),
      charity: _int(j['charity']),
      winner: _int(j['winner']),
      paidRunner: _intOrNull(j['paidRunner']),
      paidPlace: _intOrNull(j['paidPlace']),
      perTicket: _int(j['perTicket']),
      winningTickets: _int(j['winningTickets']),
      paid: _int(j['paid']),
      carryOut: _int(j['carryOut']),
      isFinal: j['final'] == true,
    );
  }
}

/// The current race as seen in [DisplayState.race].
class RaceState {
  const RaceState({
    required this.id,
    required this.order,
    required this.name,
    required this.runners,
    this.tickets = 0,
    this.newMoney = 0,
    this.carryIn = 0,
    this.charity = 0,
    this.net = 0,
    this.video,
    this.startedAt,
    this.result,
    this.settlement,
  });

  final String id;
  final int order;
  final String name;
  final List<RunnerState> runners;
  final int tickets;
  final int newMoney;
  final int carryIn;
  final int charity;
  final int net;
  final RaceVideo? video;
  final DateTime? startedAt;
  final List<int>? result;
  final Settlement? settlement;

  RunnerState? runner(int number) {
    for (final r in runners) {
      if (r.number == number) return r;
    }
    return null;
  }

  String runnerName(int number) => runner(number)?.name ?? 'Runner $number';

  static RaceState? fromJson(Object? json) {
    if (json is! Map) return null;
    final j = _map(json);
    final runners = _list(j['runners']).map(RunnerState.fromJson).toList()
      ..sort((a, b) => a.number.compareTo(b.number));
    final result = j['result'];
    return RaceState(
      id: _str(j['id']),
      order: _int(j['order'], 1),
      name: _str(j['name']),
      runners: runners,
      tickets: _int(j['tickets']),
      newMoney: _int(j['newMoney']),
      carryIn: _int(j['carryIn']),
      charity: _int(j['charity']),
      net: _int(j['net']),
      video: RaceVideo.fromJson(j['video']),
      startedAt: _date(j['startedAt']),
      result: result is List ? result.map((e) => _int(e)).toList() : null,
      settlement: Settlement.fromJson(j['settlement']),
    );
  }
}

/// Entry of [DisplayState.races].
class RaceSummary {
  const RaceSummary({
    required this.id,
    required this.order,
    required this.name,
    required this.status,
    this.winner,
  });

  final String id;
  final int order;
  final String name;

  /// `pending` | `active` | `done`.
  final String status;
  final int? winner;

  factory RaceSummary.fromJson(Object? json) {
    final j = _map(json);
    return RaceSummary(
      id: _str(j['id']),
      order: _int(j['order'], 1),
      name: _str(j['name']),
      status: _str(j['status'], 'pending'),
      winner: _intOrNull(j['winner']),
    );
  }
}

class NightTotals {
  const NightTotals({
    this.tickets = 0,
    this.newMoney = 0,
    this.charity = 0,
    this.paidOut = 0,
  });

  final int tickets;
  final int newMoney;
  final int charity;
  final int paidOut;

  factory NightTotals.fromJson(Object? json) {
    final j = _map(json);
    return NightTotals(
      tickets: _int(j['tickets']),
      newMoney: _int(j['newMoney']),
      charity: _int(j['charity']),
      paidOut: _int(j['paidOut']),
    );
  }
}

/// `GET /api/public/state` and `state` inside the admin overview.
class DisplayState {
  const DisplayState({
    required this.serverTime,
    required this.night,
    required this.phase,
    this.race,
    this.totalRaces = 0,
    this.races = const [],
    this.rollover = 0,
    this.totals = const NightTotals(),
    this.hostEnabled = false,
  });

  final DateTime? serverTime;
  final NightConfig night;
  final Phase phase;
  final RaceState? race;
  final int totalRaces;
  final List<RaceSummary> races;
  final int rollover;
  final NightTotals totals;

  /// Whether the Virtual Host (TV announcements) is switched on.
  final bool hostEnabled;

  /// The next race that will open for betting (welcome / result phases).
  RaceSummary? get nextPendingRace {
    final pending = races.where((r) => r.status == 'pending').toList()
      ..sort((a, b) => a.order.compareTo(b.order));
    return pending.isEmpty ? null : pending.first;
  }

  factory DisplayState.fromJson(Object? json) {
    final j = _map(json);
    final races = _list(j['races']).map(RaceSummary.fromJson).toList()
      ..sort((a, b) => a.order.compareTo(b.order));
    return DisplayState(
      serverTime: _date(j['serverTime']),
      night: NightConfig.fromJson(j['night']),
      phase: Phase.parse(j['phase']),
      race: RaceState.fromJson(j['race']),
      totalRaces: _int(j['totalRaces'], races.length),
      races: races,
      rollover: _int(j['rollover']),
      totals: NightTotals.fromJson(j['totals']),
      hostEnabled: _map(j['host'])['enabled'] == true,
    );
  }
}

/// Entry of the admin overview `races` list (only the parts the POS needs).
class AdminRace {
  const AdminRace({
    required this.id,
    required this.order,
    required this.name,
    required this.status,
    this.tickets = 0,
    this.units = const {},
  });

  final String id;
  final int order;
  final String name;
  final String status;
  final int tickets;

  /// Non-voided ticket count per runner number.
  final Map<int, int> units;

  factory AdminRace.fromJson(Object? json) {
    final j = _map(json);
    final units = <int, int>{};
    _map(j['units']).forEach((k, v) {
      final n = int.tryParse(k);
      if (n != null) units[n] = _int(v);
    });
    return AdminRace(
      id: _str(j['id']),
      order: _int(j['order'], 1),
      name: _str(j['name']),
      status: _str(j['status'], 'pending'),
      tickets: _int(j['tickets']),
      units: units,
    );
  }
}

/// `GET /api/admin/overview`.
class AdminOverview {
  const AdminOverview({
    required this.config,
    required this.phase,
    required this.currentRaceId,
    required this.races,
    required this.state,
  });

  final NightConfig config;
  final Phase phase;
  final String? currentRaceId;
  final List<AdminRace> races;
  final DisplayState state;

  /// Stake per ticket in pence (server config wins over the display copy).
  int get stake => config.stake > 0 ? config.stake : state.night.stake;

  /// The race currently open (or last opened), if any.
  RaceState? get race => state.race;

  factory AdminOverview.fromJson(Object? json) {
    final j = _map(json);
    final state = DisplayState.fromJson(j['state']);
    final rawId = j['currentRaceId'];
    return AdminOverview(
      config: j['config'] is Map
          ? NightConfig.fromJson(j['config'])
          : state.night,
      phase: j.containsKey('phase') ? Phase.parse(j['phase']) : state.phase,
      currentRaceId: rawId == null ? state.race?.id : _str(rawId),
      races: _list(j['races']).map(AdminRace.fromJson).toList(),
      state: state,
    );
  }
}

/// One £1 ticket.
class Bet {
  const Bet({
    required this.id,
    required this.ticketNo,
    required this.raceId,
    required this.runner,
    required this.stake,
    required this.createdAt,
    this.voided = false,
  });

  final String id;
  final int ticketNo;
  final String raceId;
  final int runner;
  final int stake;
  final DateTime createdAt;
  final bool voided;

  factory Bet.fromJson(Object? json) {
    final j = _map(json);
    return Bet(
      id: _str(j['id']),
      ticketNo: _int(j['ticketNo']),
      raceId: _str(j['raceId']),
      runner: _int(j['runner']),
      stake: _int(j['stake'], 100),
      createdAt: _date(j['createdAt']) ?? DateTime.now(),
      voided: j['voided'] == true,
    );
  }
}

/// `POST /api/bets` response.
class PlaceBetResult {
  const PlaceBetResult({
    required this.tickets,
    required this.raceId,
    required this.raceOrder,
    required this.raceName,
    required this.runnerNumber,
    required this.runnerName,
  });

  final List<Bet> tickets;
  final String raceId;
  final int raceOrder;
  final String raceName;
  final int runnerNumber;
  final String runnerName;

  factory PlaceBetResult.fromJson(Object? json) {
    final j = _map(json);
    final race = _map(j['race']);
    final runner = _map(j['runner']);
    final tickets = _list(j['tickets']).map(Bet.fromJson).toList();
    return PlaceBetResult(
      tickets: tickets,
      raceId: _str(race['id'], tickets.isEmpty ? '' : tickets.first.raceId),
      raceOrder: _int(race['order'], 0),
      raceName: _str(race['name']),
      runnerNumber: _int(
        runner['number'],
        tickets.isEmpty ? 0 : tickets.first.runner,
      ),
      runnerName: _str(runner['name']),
    );
  }
}
