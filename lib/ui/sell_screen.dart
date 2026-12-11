import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../api/api_client.dart';
import '../api/models.dart';
import '../api/money.dart';
import '../app_controller.dart';
import '../printing/ticket_printer.dart';
import '../theme.dart';
import 'tickets_screen.dart';
import 'widgets/chunky.dart';
import 'widgets/runner_grid.dart';

/// Main till screen: sell tickets, see the pool, drive the night's phases.
class SellScreen extends StatefulWidget {
  const SellScreen({
    super.key,
    required this.controller,
    this.pollInterval = const Duration(seconds: 2),
  });

  final AppController controller;
  final Duration pollInterval;

  @override
  State<SellScreen> createState() => _SellScreenState();
}

enum _MenuAction { tickets, reprint, replayHost, stopHost, refresh, signOut }

class _SellScreenState extends State<SellScreen> with WidgetsBindingObserver {
  final ValueNotifier<AdminOverview?> _overview = ValueNotifier(null);
  Timer? _timer;

  /// Ticket counts per runner are hidden from anyone looking at the till; the
  /// eye button shows them for a few seconds.
  bool _showTickets = false;
  Timer? _hideTicketsTimer;

  void _toggleTickets() {
    _hideTicketsTimer?.cancel();
    setState(() => _showTickets = !_showTickets);
    if (_showTickets) {
      _hideTicketsTimer = Timer(const Duration(seconds: 10), () {
        if (mounted) setState(() => _showTickets = false);
      });
    }
  }

  bool _fetching = false;
  bool _offline = false;
  String? _loadError;

  int _qty = 1;
  static const _maxQty = 10;
  int? _sellingRunner;
  bool _controlBusy = false;
  bool _printWarned = false;

  ApiClient get _api => widget.controller.api;
  TicketPrinter get _printer => widget.controller.printer;
  AdminOverview? get _ov => _overview.value;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _refresh();
    _startPolling();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _timer?.cancel();
    _hideTicketsTimer?.cancel();
    _overview.dispose();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      _refresh();
      _startPolling();
    } else if (state == AppLifecycleState.paused) {
      _timer?.cancel();
    }
  }

  void _startPolling() {
    _timer?.cancel();
    _timer = Timer.periodic(widget.pollInterval, (_) => _refresh());
  }

  Future<void> _refresh() async {
    if (_fetching || !widget.controller.isLoggedIn) return;
    _fetching = true;
    try {
      final ov = await _api.overview();
      if (!mounted) return;
      _overview.value = ov;
      setState(() {
        _offline = false;
        _loadError = null;
      });
    } on ApiException catch (e) {
      if (!mounted || e.isUnauthorized) return; // 401 handled by controller
      setState(() => _loadError = e.message);
    } on NetworkException {
      if (!mounted) return;
      setState(() => _offline = true);
    } catch (e) {
      if (!mounted) return;
      setState(() => _loadError = 'Could not read the server: $e');
    } finally {
      _fetching = false;
    }
  }

  // ---------------------------------------------------------------- selling

  bool get _canSell {
    final ov = _ov;
    return ov != null &&
        ov.phase == Phase.betting &&
        ov.race != null &&
        _sellingRunner == null;
  }

  Future<void> _sell(RunnerState runner) async {
    final ov = _ov;
    if (!_canSell || ov == null) return;
    final race = ov.race!;
    final raceId = ov.currentRaceId ?? race.id;
    final count = _qty;
    // One idempotency key per sale: every retry re-sends the same key so the
    // server can never create the tickets twice.
    final clientId = newClientId();

    setState(() => _sellingRunner = runner.number);
    try {
      PlaceBetResult? sale;
      while (sale == null) {
        try {
          sale = await _api.placeBetsWithRetry(
            raceId: raceId,
            runner: runner.number,
            count: count,
            clientId: clientId,
          );
        } on NetworkException {
          if (!mounted || !await _askRetrySale(runner, count)) return;
        } on ApiException catch (e) {
          if (!e.isServerError) rethrow;
          if (!mounted || !await _askRetrySale(runner, count)) return;
        }
      }
      if (!mounted) return;
      setState(() => _qty = 1);

      final tickets = TicketData.fromSale(
        sale,
        fallbackRaceName: race.name,
        fallbackRunnerName: runner.name,
        fallbackRaceOrder: race.order,
      );
      _showSaleSnack(
        sale,
        tickets.isEmpty ? runner.name : tickets.first.runnerName,
      );
      unawaited(_printTickets(tickets));
      unawaited(_refresh());
    } on ApiException catch (e) {
      if (!mounted || e.isUnauthorized) return;
      _snack(
        e.isConflict
            ? 'Not sold: betting is not open for this race. Refreshing...'
            : 'Not sold: ${e.message}',
      );
      if (e.isConflict) unawaited(_refresh());
    } finally {
      if (mounted) setState(() => _sellingRunner = null);
    }
  }

  Future<bool> _askRetrySale(RunnerState runner, int count) {
    return confirmDialog(
      context,
      title: 'Sale not confirmed',
      message:
          'The server did not answer for $count x #${runner.number} '
          '${runner.name}.\n\nNo ticket has printed. Tap RETRY: the same sale '
          'is re-sent, so it can never be charged twice.',
      confirmLabel: 'RETRY',
      confirmColor: RN.yellow,
    );
  }

  Future<void> _printTickets(List<TicketData> tickets) async {
    final ok = await _printer.printTickets(tickets);
    if (ok) _printWarned = false; // warn again if the printer fails later
    if (!ok && mounted && !_printWarned) {
      _printWarned = true;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          backgroundColor: RN.red,
          content: Text(
            'Printer not available: tickets were sold but not '
            'printed. Write the ticket numbers down or use Reprint last.',
          ),
          duration: Duration(seconds: 6),
        ),
      );
    }
  }

  void _showSaleSnack(PlaceBetResult sale, String runnerName) {
    final t = sale.tickets;
    if (t.isEmpty) return;
    final nos = t.map((b) => b.ticketNo).toList()..sort();
    final range = nos.length == 1
        ? 'Ticket ${nos.first}'
        : 'Tickets ${nos.first}-${nos.last}';
    final cash = t.fold<int>(0, (s, b) => s + b.stake);
    final messenger = ScaffoldMessenger.of(context);
    messenger.hideCurrentSnackBar();
    messenger.showSnackBar(
      SnackBar(
        duration: const Duration(seconds: 8),
        persist: false,
        content: Text(
          'SOLD ${t.length} x #${sale.runnerNumber} $runnerName  ·  $range  ·  '
          'take ${formatPence(cash)}',
        ),
        action: SnackBarAction(label: 'VOID', onPressed: () => _voidSale(t)),
      ),
    );
  }

  Future<void> _voidSale(List<Bet> tickets) async {
    var voided = 0;
    String? error;
    for (final b in tickets) {
      try {
        await _api.voidBet(b.id);
        voided++;
      } on ApiException catch (e) {
        if (e.isUnauthorized) return;
        error = e.isConflict ? 'betting has closed' : e.message;
      } on NetworkException catch (e) {
        error = e.toString();
      }
    }
    if (!mounted) return;
    _snack(
      error == null
          ? 'Voided $voided ticket${voided == 1 ? '' : 's'}. Tear up the printout and refund.'
          : 'Voided $voided of ${tickets.length}: $error',
      color: error == null ? RN.ink : RN.red,
    );
    unawaited(_refresh());
  }

  void _snack(String text, {Color color = RN.ink}) {
    final m = ScaffoldMessenger.of(context);
    m.hideCurrentSnackBar();
    m.showSnackBar(SnackBar(backgroundColor: color, content: Text(text)));
  }

  // ---------------------------------------------------------------- control

  Future<void> _advance() async {
    final ov = _ov;
    if (ov == null || _controlBusy || !ov.phase.canAdvance) return;
    final phase = ov.phase;
    if (phase == Phase.betting) {
      final race = ov.race;
      final ok = await confirmDialog(
        context,
        title: 'Close betting?',
        message:
            'Stops ticket sales on every till for '
            '${race == null ? 'this race' : 'Race ${race.order}'} '
            '(${race?.tickets ?? 0} tickets sold) and reveals the payouts on the TV.',
        confirmLabel: 'CLOSE BETTING',
      );
      if (!ok) return;
    }
    await _control(() => _api.advance(phase));
  }

  Future<void> _back() async {
    final ov = _ov;
    if (ov == null || _controlBusy || !ov.phase.canGoBack) return;
    final phase = ov.phase;
    final what = switch (phase) {
      Phase.closed => 'Re-open betting for this race.',
      Phase.racing => 'Stop the race and go back to "betting closed".',
      Phase.result => 'Un-settle this race and go back to racing. The result is hidden again.',
      _ => '',
    };
    final ok = await confirmDialog(
      context,
      title: 'Undo step?',
      message: what,
      confirmLabel: 'UNDO',
      confirmColor: RN.yellow,
    );
    if (!ok) return;
    await _control(() => _api.back(phase));
  }

  Future<void> _control(Future<Phase> Function() call) async {
    setState(() => _controlBusy = true);
    try {
      await call();
    } on ApiException catch (e) {
      if (!mounted || e.isUnauthorized) return;
      _snack(
        e.isConflict
            ? 'Already changed on another device. Screen refreshed.'
            : e.message,
        color: RN.red,
      );
    } on NetworkException catch (e) {
      if (mounted) _snack(e.toString(), color: RN.red);
    } finally {
      if (mounted) setState(() => _controlBusy = false);
      await _refresh();
    }
  }

  // ------------------------------------------------------------------- menu

  Future<void> _onMenu(_MenuAction a) async {
    switch (a) {
      case _MenuAction.tickets:
        final race = _ov?.race;
        if (race == null) {
          _snack('No race is open yet.');
          return;
        }
        await Navigator.of(context).push(
          MaterialPageRoute<void>(
            builder: (_) => TicketsScreen(
              api: _api,
              printer: _printer,
              overview: _overview,
              onChanged: _refresh,
            ),
          ),
        );
      case _MenuAction.reprint:
        if (_printer.lastPrinted.isEmpty) {
          _snack('Nothing printed yet.');
          return;
        }
        final ok = await _printer.reprintLast();
        if (mounted) {
          _snack(
            ok ? 'Reprinted last sale.' : 'Printer not available.',
            color: ok ? RN.ink : RN.red,
          );
        }
      case _MenuAction.replayHost:
      case _MenuAction.stopHost:
        try {
          await _api.announce(replay: a == _MenuAction.replayHost);
          if (!mounted) return;
          _snack(
            a == _MenuAction.replayHost
                ? 'Replaying on the TV'
                : 'Host stopped',
          );
        } on ApiException catch (e) {
          if (!mounted || e.isUnauthorized) return;
          _snack(e.message, color: RN.red);
        } on NetworkException catch (e) {
          if (!mounted) return;
          _snack(e.toString(), color: RN.red);
        }
      case _MenuAction.refresh:
        await _refresh();
      case _MenuAction.signOut:
        final ok = await confirmDialog(
          context,
          title: 'Log out?',
          message: 'This till will need the admin password again.',
          confirmLabel: 'LOG OUT',
        );
        if (ok) await widget.controller.signOut();
    }
  }

  // ------------------------------------------------------------------ build

  @override
  Widget build(BuildContext context) {
    final ov = _ov;
    return Scaffold(
      appBar: AppBar(
        toolbarHeight: 52,
        title: const FittedBox(
          fit: BoxFit.scaleDown,
          alignment: Alignment.centerLeft,
          child: Text('RACE NIGHT'),
        ),
        actions: [
          if (ov != null)
            Padding(
              padding: const EdgeInsets.only(right: 4),
              child: Center(child: PhaseBadge(ov.phase)),
            ),
          IconButton(
            tooltip: _showTickets
                ? 'Hide tickets per runner'
                : 'Show tickets per runner',
            onPressed: _toggleTickets,
            icon: Icon(_showTickets ? Icons.visibility : Icons.visibility_off),
          ),
          PopupMenuButton<_MenuAction>(
            tooltip: 'More',
            onSelected: _onMenu,
            itemBuilder: (_) => [
              const PopupMenuItem(
                value: _MenuAction.tickets,
                child: Text('Recent tickets'),
              ),
              const PopupMenuItem(
                value: _MenuAction.reprint,
                child: Text('Reprint last'),
              ),
              if (_ov?.state.hostEnabled ?? false) ...const [
                PopupMenuItem(
                  value: _MenuAction.replayHost,
                  child: Text('Replay announcement'),
                ),
                PopupMenuItem(
                  value: _MenuAction.stopHost,
                  child: Text('Stop announcement'),
                ),
              ],
              const PopupMenuItem(
                value: _MenuAction.refresh,
                child: Text('Refresh'),
              ),
              const PopupMenuItem(
                value: _MenuAction.signOut,
                child: Text('Log out'),
              ),
            ],
          ),
        ],
      ),
      body: SafeArea(
        child: Column(
          children: [
            if (_offline) const _Strip('OFFLINE: retrying...', RN.red),
            if (!_offline && _loadError != null) _Strip(_loadError!, RN.yellow),
            Expanded(
              child: ov == null
                  ? const Center(child: CircularProgressIndicator())
                  : LayoutBuilder(builder: (context, c) => _body(ov, c)),
            ),
            if (ov != null) _controlBar(ov),
          ],
        ),
      ),
    );
  }

  Widget _body(AdminOverview ov, BoxConstraints c) {
    final landscape = c.maxWidth > c.maxHeight * 1.15;
    final runners = ov.race?.runners ?? const <RunnerState>[];
    final winner = ov.phase == Phase.result
        ? ov.race?.settlement?.winner ?? ov.race?.result?.first
        : null;

    Widget grid(int columns) => runners.isEmpty
        ? const Center(
            child: Text(
              'Runners appear when a race opens.',
              style: TextStyle(fontSize: 18, fontWeight: FontWeight.w800),
            ),
          )
        : RunnerGrid(
            runners: runners,
            columns: columns,
            enabled: _canSell,
            busyRunner: _sellingRunner,
            winner: winner,
            onTap: _sell,
            showTickets: _showTickets,
          );

    const pad = EdgeInsets.fromLTRB(12, 10, 12, 10);

    if (landscape) {
      return Padding(
        padding: pad,
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            SizedBox(
              width: (c.maxWidth * 0.36).clamp(240.0, 420.0),
              child: SingleChildScrollView(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    _header(ov),
                    const SizedBox(height: 8),
                    _stats(ov, wrap: true),
                    const SizedBox(height: 10),
                    _sellBar(ov),
                  ],
                ),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(child: grid(4)),
          ],
        ),
      );
    }

    final top = [
      _header(ov),
      const SizedBox(height: 8),
      _stats(ov),
      const SizedBox(height: 10),
      _sellBar(ov),
      const SizedBox(height: 12),
    ];

    // Very short screens: scroll rather than squash the tiles.
    if (c.maxHeight < 480) {
      return SingleChildScrollView(
        padding: pad,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            ...top,
            SizedBox(height: 4 * 76, child: grid(2)),
          ],
        ),
      );
    }
    return Padding(
      padding: pad,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          ...top,
          Expanded(child: grid(2)),
        ],
      ),
    );
  }

  Widget _header(AdminOverview ov) {
    final race = ov.race;
    final s = ov.state;
    final String kicker;
    final String title;
    if (ov.phase == Phase.finale) {
      kicker = s.night.title.toUpperCase();
      title = 'That\'s a wrap!';
    } else if (race == null || ov.phase == Phase.welcome) {
      final next = s.nextPendingRace;
      kicker = s.night.title.toUpperCase();
      title = next == null
          ? 'No races set up yet'
          : 'Up first: Race ${next.order}${next.name.isEmpty ? '' : ' · ${next.name}'}';
    } else {
      kicker =
          'RACE ${race.order}'
          '${s.totalRaces > 0 ? ' OF ${s.totalRaces}' : ''}';
      title = race.name.isEmpty ? 'Race ${race.order}' : race.name;
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
          color: RN.ink,
          child: Text(
            kicker,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(
              color: RN.yellow,
              fontWeight: FontWeight.w900,
              fontSize: 15,
              letterSpacing: 1.5,
            ),
          ),
        ),
        const SizedBox(height: 4),
        Text(
          title,
          maxLines: 2,
          overflow: TextOverflow.ellipsis,
          style: const TextStyle(
            fontSize: 28,
            fontWeight: FontWeight.w900,
            height: 1.0,
            letterSpacing: -0.8,
          ),
        ),
      ],
    );
  }

  Widget _stats(AdminOverview ov, {bool wrap = false}) {
    final race = ov.race;
    final s = ov.state;
    final inRace =
        race != null && ov.phase != Phase.welcome && ov.phase != Phase.finale;
    final items = inRace
        ? [
            StatBlock(label: 'TICKETS', value: '${race.tickets}'),
            StatBlock(label: 'TAKEN', value: formatPence(race.newMoney)),
            StatBlock(
              label: 'ROLLOVER',
              value: formatPence(race.carryIn),
              color: race.carryIn > 0 ? RN.yellow : RN.white,
            ),
            StatBlock(
              label: 'POOL',
              value: formatPence(race.net),
              color: RN.red,
            ),
          ]
        : [
            StatBlock(label: 'TICKETS', value: '${s.totals.tickets}'),
            StatBlock(label: 'TAKEN', value: formatPence(s.totals.newMoney)),
            StatBlock(
              label: 'ROLLOVER',
              value: formatPence(s.rollover),
              color: s.rollover > 0 ? RN.yellow : RN.white,
            ),
            StatBlock(
              label: 'PAID OUT',
              value: formatPence(s.totals.paidOut),
              color: RN.red,
            ),
          ];
    if (wrap) {
      return GridView.count(
        crossAxisCount: 2,
        shrinkWrap: true,
        physics: const NeverScrollableScrollPhysics(),
        mainAxisSpacing: 6,
        crossAxisSpacing: 6,
        childAspectRatio: 2.3,
        children: items,
      );
    }
    return Row(
      children: [
        for (var i = 0; i < items.length; i++) ...[
          if (i > 0) const SizedBox(width: 6),
          Expanded(child: items[i]),
        ],
      ],
    );
  }

  /// Quantity stepper while betting, otherwise a status message.
  Widget _sellBar(AdminOverview ov) {
    if (ov.phase != Phase.betting || ov.race == null) {
      return _StatusPanel(message: _statusMessage(ov), phase: ov.phase);
    }
    final stake = ov.stake;
    return Row(
      children: [
        _StepButton(
          icon: Icons.remove,
          tooltip: 'Fewer tickets',
          onPressed: _qty > 1 ? () => setState(() => _qty--) : null,
        ),
        const SizedBox(width: 8),
        Expanded(
          child: Container(
            height: 56,
            decoration: RN.block(RN.white, shadow: false),
            alignment: Alignment.center,
            child: FittedBox(
              fit: BoxFit.scaleDown,
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 8),
                child: Text.rich(
                  TextSpan(
                    children: [
                      TextSpan(
                        text: '$_qty',
                        style: const TextStyle(
                          fontSize: 30,
                          fontWeight: FontWeight.w900,
                        ),
                      ),
                      TextSpan(
                        text: ' TICKET${_qty == 1 ? '' : 'S'}  ',
                        style: const TextStyle(
                          fontSize: 15,
                          fontWeight: FontWeight.w900,
                        ),
                      ),
                      TextSpan(
                        text: 'TAKE ${formatPence(stake * _qty)}',
                        style: const TextStyle(
                          fontSize: 18,
                          fontWeight: FontWeight.w900,
                          color: RN.red,
                        ),
                      ),
                    ],
                  ),
                  maxLines: 1,
                ),
              ),
            ),
          ),
        ),
        const SizedBox(width: 8),
        _StepButton(
          icon: Icons.add,
          tooltip: 'More tickets',
          onPressed: _qty < _maxQty ? () => setState(() => _qty++) : null,
        ),
      ],
    );
  }

  String _statusMessage(AdminOverview ov) {
    final race = ov.race;
    switch (ov.phase) {
      case Phase.welcome:
        return 'Selling is off until the night starts. Tap "Start race night" '
            'to open betting for the first race.';
      case Phase.betting:
        return 'No race is open.';
      case Phase.closed:
        return 'Betting closed: no more sales. The TV is showing what each '
            'runner pays.';
      case Phase.racing:
        return 'They\'re off! Selling reopens for the next race.';
      case Phase.result:
        final st = race?.settlement;
        if (st == null || race == null) return 'Race settled.';
        final paid = st.paidRunner;
        if (paid == null || st.winningTickets == 0) {
          return 'Winner #${st.winner} ${race.runnerName(st.winner)}. '
              'No winning tickets: ${formatPence(st.carryOut)} rolls over!';
        }
        final place = (st.paidPlace ?? 1) > 1
            ? ' (paid down to place ${st.paidPlace})'
            : '';
        return 'Winner #${st.winner} ${race.runnerName(st.winner)}. '
            'Pay ${formatPence(st.perTicket)} per ticket on '
            '#$paid$place · ${st.winningTickets} winning ticket'
            '${st.winningTickets == 1 ? '' : 's'}.';
      case Phase.finale:
        final t = ov.state.totals;
        return 'Night complete. ${t.tickets} tickets, ${formatPence(t.newMoney)} '
            'taken${t.charity > 0 ? ', ${formatPence(t.charity)} to charity' : ''}.';
    }
  }

  Widget _controlBar(AdminOverview ov) {
    final phase = ov.phase;
    return Container(
      decoration: const BoxDecoration(
        color: RN.paper,
        border: Border(
          top: BorderSide(color: RN.ink, width: RN.borderWidth),
        ),
      ),
      padding: const EdgeInsets.fromLTRB(12, 10, 16, 14),
      child: Row(
        children: [
          Expanded(
            child: ChunkyButton(
              color: phase == Phase.betting ? RN.red : RN.yellow,
              minHeight: 60,
              semanticLabel: phase.nextStepLabel,
              onPressed:
                  phase.canAdvance && !_controlBusy && _sellingRunner == null
                  ? _advance
                  : null,
              child: _controlBusy
                  ? const SizedBox(
                      width: 26,
                      height: 26,
                      child: CircularProgressIndicator(
                        strokeWidth: 4,
                        color: RN.ink,
                      ),
                    )
                  : FittedBox(
                      fit: BoxFit.scaleDown,
                      child: Text(
                        phase.nextStepLabel.toUpperCase(),
                        maxLines: 1,
                        style: const TextStyle(fontSize: 20),
                      ),
                    ),
            ),
          ),
          const SizedBox(width: 12),
          ChunkyButton(
            color: RN.white,
            minHeight: 60,
            padding: const EdgeInsets.symmetric(horizontal: 12),
            semanticLabel: 'Undo step',
            onPressed: phase.canGoBack && !_controlBusy ? _back : null,
            child: const Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(Icons.undo),
                SizedBox(width: 4),
                Text('UNDO', style: TextStyle(fontSize: 15)),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _StepButton extends StatelessWidget {
  const _StepButton({
    required this.icon,
    required this.tooltip,
    required this.onPressed,
  });
  final IconData icon;
  final String tooltip;
  final VoidCallback? onPressed;

  @override
  Widget build(BuildContext context) => Tooltip(
    message: tooltip,
    child: SizedBox(
      width: 64,
      child: ChunkyButton(
        color: RN.yellow,
        padding: EdgeInsets.zero,
        onPressed: onPressed,
        child: Icon(icon, size: 32),
      ),
    ),
  );
}

class _StatusPanel extends StatelessWidget {
  const _StatusPanel({required this.message, required this.phase});
  final String message;
  final Phase phase;

  @override
  Widget build(BuildContext context) {
    final bg = phase == Phase.result ? RN.yellow : RN.ink;
    final fg = RN.onColor(bg);
    return Container(
      constraints: const BoxConstraints(minHeight: 56),
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: RN.block(bg, shadow: false),
      child: Row(
        children: [
          Icon(
            phase == Phase.result ? Icons.emoji_events : Icons.block,
            color: fg,
            size: 28,
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              message,
              maxLines: 3,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                color: fg,
                fontSize: 16,
                fontWeight: FontWeight.w800,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _Strip extends StatelessWidget {
  const _Strip(this.text, this.color);
  final String text;
  final Color color;

  @override
  Widget build(BuildContext context) => Container(
    width: double.infinity,
    color: color,
    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
    child: Text(
      text,
      maxLines: 2,
      overflow: TextOverflow.ellipsis,
      style: TextStyle(
        color: RN.onColor(color),
        fontWeight: FontWeight.w900,
        fontSize: 15,
      ),
    ),
  );
}
