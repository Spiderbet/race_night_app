import 'package:material_ui/material_ui.dart';

import '../../api/models.dart';
import '../../theme.dart';

/// Flat colour block with a hard offset shadow that "presses in" on tap.
class ChunkyButton extends StatefulWidget {
  const ChunkyButton({
    super.key,
    required this.child,
    required this.onPressed,
    this.color = RN.yellow,
    this.disabledColor = RN.grey,
    this.padding = const EdgeInsets.symmetric(horizontal: 18, vertical: 14),
    this.minHeight = 56,
    this.semanticLabel,
  });

  final Widget child;
  final VoidCallback? onPressed;
  final Color color;
  final Color disabledColor;
  final EdgeInsetsGeometry padding;
  final double minHeight;
  final String? semanticLabel;

  @override
  State<ChunkyButton> createState() => _ChunkyButtonState();
}

class _ChunkyButtonState extends State<ChunkyButton> {
  bool _down = false;

  void _set(bool v) {
    if (_down != v) setState(() => _down = v);
  }

  @override
  Widget build(BuildContext context) {
    final enabled = widget.onPressed != null;
    final bg = enabled ? widget.color : widget.disabledColor;
    final fg = RN.onColor(bg);
    final pressed = _down && enabled;
    return Semantics(
      button: true,
      enabled: enabled,
      label: widget.semanticLabel,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTapDown: enabled ? (_) => _set(true) : null,
        onTapUp: enabled ? (_) => _set(false) : null,
        onTapCancel: () => _set(false),
        onTap: widget.onPressed,
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 60),
          constraints: BoxConstraints(minHeight: widget.minHeight),
          transform: pressed
              ? Matrix4.translationValues(
                  RN.shadowOffset.dx,
                  RN.shadowOffset.dy,
                  0,
                )
              : Matrix4.identity(),
          decoration: RN.block(bg, shadow: enabled && !pressed),
          padding: widget.padding,
          alignment: Alignment.center,
          child: DefaultTextStyle.merge(
            style: TextStyle(
              color: fg,
              fontWeight: FontWeight.w900,
              fontSize: 18,
              letterSpacing: 0.2,
            ),
            textAlign: TextAlign.center,
            child: IconTheme.merge(
              data: IconThemeData(color: fg, size: 26),
              child: widget.child,
            ),
          ),
        ),
      ),
    );
  }
}

/// Solid colour phase label.
class PhaseBadge extends StatelessWidget {
  const PhaseBadge(this.phase, {super.key});
  final Phase phase;

  @override
  Widget build(BuildContext context) {
    final bg = RN.phaseColor(phase);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
      decoration: BoxDecoration(
        color: bg,
        border: Border.all(color: RN.ink, width: 2),
        borderRadius: RN.radius,
      ),
      child: Text(
        phase.label,
        style: TextStyle(
          color: RN.onColor(bg),
          fontWeight: FontWeight.w900,
          fontSize: 14,
          letterSpacing: 1,
        ),
      ),
    );
  }
}

/// Small labelled number, e.g. POOL £42.
class StatBlock extends StatelessWidget {
  const StatBlock({
    super.key,
    required this.label,
    required this.value,
    this.color = RN.white,
  });

  final String label;
  final String value;
  final Color color;

  @override
  Widget build(BuildContext context) {
    final fg = RN.onColor(color);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
      decoration: BoxDecoration(
        color: color,
        border: Border.all(color: RN.ink, width: 2),
        borderRadius: RN.radius,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          FittedBox(
            fit: BoxFit.scaleDown,
            alignment: Alignment.centerLeft,
            child: Text(
              label,
              maxLines: 1,
              style: TextStyle(
                color: fg,
                fontSize: 11,
                fontWeight: FontWeight.w900,
                letterSpacing: 1,
              ),
            ),
          ),
          FittedBox(
            fit: BoxFit.scaleDown,
            alignment: Alignment.centerLeft,
            child: Text(
              value,
              style: TextStyle(
                color: fg,
                fontSize: 24,
                fontWeight: FontWeight.w900,
                height: 1.1,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// Square confirm dialog with chunky buttons. Resolves to true on confirm.
Future<bool> confirmDialog(
  BuildContext context, {
  required String title,
  required String message,
  required String confirmLabel,
  Color confirmColor = RN.red,
}) async {
  final result = await showDialog<bool>(
    context: context,
    builder: (ctx) => AlertDialog(
      title: Text(title),
      content: Text(message),
      actionsPadding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
      actions: [
        Row(
          children: [
            Expanded(
              child: ChunkyButton(
                color: RN.white,
                onPressed: () => Navigator.of(ctx).pop(false),
                child: const Text('Cancel'),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: ChunkyButton(
                color: confirmColor,
                onPressed: () => Navigator.of(ctx).pop(true),
                child: Text(confirmLabel),
              ),
            ),
          ],
        ),
      ],
    ),
  );
  return result ?? false;
}
