import 'package:material_ui/material_ui.dart';
import 'package:intl/intl.dart';

import '../api/api_client.dart';
import '../api/models.dart';
import '../printing/ticket_printer.dart';
import '../theme.dart';
import 'widgets/chunky.dart';
import 'widgets/saddle_cloth.dart';

/// Recent tickets for the current race, with void (while betting) and reprint.
class TicketsScreen extends StatefulWidget {
  const TicketsScreen({
    super.key,
    required this.api,
    required this.printer,
    required this.overview,
    this.onChanged,
  });

  final ApiClient api;
  final TicketPrinter printer;

  /// Live overview from the selling screen's poller.
  final ValueNotifier<AdminOverview?> overview;
  final VoidCallback? onChanged;

  @override
  State<TicketsScreen> createState() => _TicketsScreenState();
}

class _TicketsScreenState extends State<TicketsScreen> {
  List<Bet>? _bets;
  String? _error;
  bool _loading = false;
  final Set<String> _voiding = {};
  late final String? _raceId = widget.overview.value?.race?.id;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final raceId = _raceId;
    if (raceId == null) return;
    setState(() => _loading = true);
    try {
      final bets = await widget.api.listBets(raceId);
      if (!mounted) return;
      setState(() {
        _bets = bets;
        _error = null;
      });
    } on ApiException catch (e) {
      if (mounted && !e.isUnauthorized) setState(() => _error = e.message);
    } on NetworkException catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _void(Bet bet, RaceState race) async {
    final ok = await confirmDialog(
      context,
      title: 'Void ticket ${bet.ticketNo}?',
      message:
          '#${bet.runner} ${race.runnerName(bet.runner)}. '
          'Take the printed ticket back and refund the cash.',
      confirmLabel: 'VOID',
    );
    if (!ok) return;
    setState(() => _voiding.add(bet.id));
    try {
      await widget.api.voidBet(bet.id);
      widget.onChanged?.call();
      await _load();
    } on ApiException catch (e) {
      if (mounted && !e.isUnauthorized) {
        _snack(e.isConflict ? 'Too late: betting has closed.' : e.message);
      }
    } on NetworkException catch (e) {
      if (mounted) _snack(e.toString());
    } finally {
      if (mounted) setState(() => _voiding.remove(bet.id));
    }
  }

  Future<void> _reprint(Bet bet, RaceState race) async {
    final ok = await widget.printer.printTickets([
      TicketData(
        raceOrder: race.order,
        raceName: race.name,
        runnerNumber: bet.runner,
        runnerName: race.runnerName(bet.runner),
        stake: bet.stake,
        ticketNo: bet.ticketNo,
        createdAt: bet.createdAt,
        reprint: true,
      ),
    ], remember: false);
    if (mounted) {
      _snack(
        ok ? 'Reprinted ticket ${bet.ticketNo}.' : 'Printer not available.',
      );
    }
  }

  void _snack(String text) {
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(content: Text(text)));
  }

  @override
  Widget build(BuildContext context) {
    return ValueListenableBuilder<AdminOverview?>(
      valueListenable: widget.overview,
      builder: (context, ov, _) {
        final race = ov?.race;
        final sameRace = race != null && race.id == _raceId;
        final canVoid = sameRace && ov!.phase == Phase.betting;
        return Scaffold(
          appBar: AppBar(
            title: Text(
              race == null ? 'Tickets' : 'Race ${race.order} tickets',
            ),
            actions: [
              IconButton(
                tooltip: 'Refresh',
                onPressed: _loading ? null : _load,
                icon: const Icon(Icons.refresh),
              ),
            ],
          ),
          body: Column(
            children: [
              Container(
                width: double.infinity,
                color: canVoid ? RN.green : RN.yellow,
                padding: const EdgeInsets.symmetric(
                  horizontal: 12,
                  vertical: 8,
                ),
                child: Text(
                  !sameRace
                      ? 'The race has changed. Go back for the current race.'
                      : canVoid
                      ? 'Betting is open: tickets can be voided.'
                      : 'Betting closed: tickets can no longer be voided.',
                  style: TextStyle(
                    fontWeight: FontWeight.w900,
                    fontSize: 15,
                    color: canVoid ? RN.white : RN.ink,
                  ),
                ),
              ),
              Expanded(child: _list(race, canVoid)),
            ],
          ),
        );
      },
    );
  }

  Widget _list(RaceState? race, bool canVoid) {
    if (_error != null && _bets == null) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Text(
            _error!,
            textAlign: TextAlign.center,
            style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800),
          ),
        ),
      );
    }
    final bets = _bets;
    if (bets == null || race == null) {
      return const Center(child: CircularProgressIndicator());
    }
    if (bets.isEmpty) {
      return const Center(
        child: Text(
          'No tickets sold yet.',
          style: TextStyle(fontSize: 20, fontWeight: FontWeight.w900),
        ),
      );
    }
    final time = DateFormat('HH:mm:ss');
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView.separated(
        padding: const EdgeInsets.fromLTRB(12, 12, 16, 24),
        itemCount: bets.length,
        separatorBuilder: (_, _) => const SizedBox(height: 10),
        itemBuilder: (context, i) {
          final b = bets[i];
          final strike = b.voided ? TextDecoration.lineThrough : null;
          return Container(
            decoration: RN.block(
              b.voided ? RN.paper : RN.white,
              shadow: !b.voided,
            ),
            padding: const EdgeInsets.all(8),
            child: Row(
              children: [
                SaddleCloth(number: b.runner, size: const Size(52, 40)),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        '#${b.runner} ${race.runnerName(b.runner)}',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 18,
                          fontWeight: FontWeight.w900,
                          decoration: strike,
                        ),
                      ),
                      Text(
                        'Ticket ${b.ticketNo} · ${time.format(b.createdAt)}'
                        '${b.voided ? ' · VOID' : ''}',
                        style: TextStyle(
                          fontSize: 14,
                          fontWeight: FontWeight.w700,
                          color: b.voided ? RN.red : RN.ink,
                        ),
                      ),
                    ],
                  ),
                ),
                if (!b.voided)
                  IconButton(
                    tooltip: 'Reprint',
                    icon: const Icon(Icons.print),
                    onPressed: () => _reprint(b, race),
                  ),
                if (canVoid && !b.voided)
                  ChunkyButton(
                    color: RN.red,
                    minHeight: 44,
                    padding: const EdgeInsets.symmetric(horizontal: 12),
                    onPressed: _voiding.contains(b.id)
                        ? null
                        : () => _void(b, race),
                    child: const Text('VOID', style: TextStyle(fontSize: 15)),
                  ),
              ],
            ),
          );
        },
      ),
    );
  }
}
