import 'package:material_ui/material_ui.dart';

import '../../api/models.dart';
import '../../api/money.dart';
import '../../theme.dart';
import 'chunky.dart';
import 'saddle_cloth.dart';

/// The 8 runners as big tappable tiles. Always fills the space it is given
/// (no scrolling) so every runner is one tap away.
class RunnerGrid extends StatelessWidget {
  const RunnerGrid({
    super.key,
    required this.runners,
    required this.columns,
    this.enabled = true,
    this.busyRunner,
    this.winner,
    this.onTap,
    this.gap = 10,
    this.showTickets = true,
  });

  final List<RunnerState> runners;
  final int columns;
  final bool enabled;

  /// Runner whose sale is in flight (shows a spinner).
  final int? busyRunner;

  /// Winning runner to highlight (result phase).
  final int? winner;
  final ValueChanged<RunnerState>? onTap;
  final double gap;

  /// Per-runner ticket counts give away the odds, so the till hides them unless asked.
  final bool showTickets;

  @override
  Widget build(BuildContext context) {
    final rows = <List<RunnerState>>[];
    for (var i = 0; i < runners.length; i += columns) {
      rows.add(runners.sublist(i, (i + columns).clamp(0, runners.length)));
    }
    return Column(
      children: [
        for (var r = 0; r < rows.length; r++) ...[
          if (r > 0) SizedBox(height: gap),
          Expanded(
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                for (var c = 0; c < columns; c++) ...[
                  if (c > 0) SizedBox(width: gap),
                  Expanded(
                    child: c < rows[r].length
                        ? RunnerTile(
                            runner: rows[r][c],
                            enabled: enabled && busyRunner == null,
                            busy: busyRunner == rows[r][c].number,
                            isWinner: winner == rows[r][c].number,
                            showTickets: showTickets,
                            onTap: onTap == null
                                ? null
                                : () => onTap!(rows[r][c]),
                          )
                        : const SizedBox.shrink(),
                  ),
                ],
              ],
            ),
          ),
        ],
      ],
    );
  }
}

class RunnerTile extends StatelessWidget {
  const RunnerTile({
    super.key,
    required this.runner,
    this.enabled = true,
    this.busy = false,
    this.isWinner = false,
    this.onTap,
    this.showTickets = true,
  });

  final RunnerState runner;
  final bool showTickets;
  final bool enabled;
  final bool busy;
  final bool isWinner;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final bg = isWinner ? RN.yellow : RN.white;
    return ChunkyButton(
      color: bg,
      disabledColor: isWinner ? RN.yellow : RN.paper,
      minHeight: 0,
      padding: const EdgeInsets.all(6),
      semanticLabel: 'Runner ${runner.number} ${runner.name}',
      onPressed: enabled ? onTap : null,
      child: LayoutBuilder(
        builder: (context, c) {
          final h = c.maxHeight.isFinite ? c.maxHeight : 80.0;
          final cap = c.maxWidth * 0.34;
          final clothW = h < cap ? h : cap;
          final compact = h < 64;
          final pays = runner.pays;
          final showPays = pays != null && !isWinner;
          return Row(
            children: [
              SizedBox(
                width: clothW,
                height: h,
                child: Stack(
                  fit: StackFit.expand,
                  children: [
                    SaddleCloth(number: runner.number, size: Size(clothW, h)),
                    if (busy)
                      const ColoredBox(
                        color: Color(0x88FFFFFF),
                        child: Center(
                          child: SizedBox(
                            width: 28,
                            height: 28,
                            child: CircularProgressIndicator(
                              strokeWidth: 4,
                              color: RN.ink,
                            ),
                          ),
                        ),
                      ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Flexible(
                      child: Text(
                        runner.name.isEmpty
                            ? 'Runner ${runner.number}'
                            : runner.name,
                        maxLines: compact || showPays ? 1 : 2,
                        overflow: TextOverflow.ellipsis,
                        textAlign: TextAlign.left,
                        style: TextStyle(
                          fontSize: compact || showPays ? 15 : 17,
                          height: 1.05,
                          fontWeight: FontWeight.w900,
                          color: RN.ink,
                        ),
                      ),
                    ),
                    const SizedBox(height: 4),
                    // Payout (once revealed) and ticket count share one line so
                    // the tile fits however short the grid makes it.
                    Flexible(
                      flex: showPays
                          ? 1
                          : 0, // only the big payout line may shrink
                      child: FittedBox(
                        fit: BoxFit.scaleDown,
                        alignment: Alignment.centerLeft,
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          crossAxisAlignment: CrossAxisAlignment.center,
                          children: [
                            if (showPays) ...[
                              const Text(
                                'PAYS ',
                                style: TextStyle(
                                  fontSize: 12,
                                  fontWeight: FontWeight.w900,
                                  letterSpacing: 0.5,
                                  color: RN.ink,
                                ),
                              ),
                              Text(
                                formatPence(pays),
                                style: const TextStyle(
                                  fontSize: 30,
                                  height: 1.0,
                                  fontWeight: FontWeight.w900,
                                  color: RN.ink,
                                ),
                              ),
                              const SizedBox(width: 6),
                            ],
                            if (showTickets)
                              _Chip(
                                text: '${runner.tickets} TKT',
                                color: RN.ink,
                              ),
                            if (isWinner) ...[
                              if (showTickets) const SizedBox(width: 4),
                              const _Chip(text: 'WINNER', color: RN.red),
                            ],
                          ],
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ],
          );
        },
      ),
    );
  }
}

class _Chip extends StatelessWidget {
  const _Chip({required this.text, required this.color});
  final String text;
  final Color color;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
    decoration: BoxDecoration(color: color, borderRadius: RN.radius),
    child: Text(
      text,
      style: TextStyle(
        color: RN.onColor(color),
        fontSize: 14,
        fontWeight: FontWeight.w900,
        letterSpacing: 0.5,
      ),
    ),
  );
}
