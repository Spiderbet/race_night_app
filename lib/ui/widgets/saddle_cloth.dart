import 'package:material_ui/material_ui.dart';

/// Trap colours from docs/API.md ("Saddle cloths").
class SaddleSpec {
  const SaddleSpec({
    required this.number,
    required this.jacket,
    required this.numeral,
    this.pattern = SaddlePattern.solid,
  });

  final int number;

  /// Main jacket colour (for stripes / halves, the first colour).
  final Color jacket;
  final Color numeral;
  final SaddlePattern pattern;

  static const red = Color(0xFFE10600);
  static const blue = Color(0xFF0050D0);
  static const white = Color(0xFFFFFFFF);
  static const black = Color(0xFF111111);
  static const orange = Color(0xFFFF7A00);
  static const green = Color(0xFF1E9E3A);
  static const yellow = Color(0xFFFFD400);

  static const all = <SaddleSpec>[
    SaddleSpec(number: 1, jacket: red, numeral: white),
    SaddleSpec(number: 2, jacket: blue, numeral: white),
    SaddleSpec(number: 3, jacket: white, numeral: black),
    SaddleSpec(number: 4, jacket: black, numeral: white),
    SaddleSpec(number: 5, jacket: orange, numeral: black),
    SaddleSpec(
      number: 6,
      jacket: black,
      numeral: red,
      pattern: SaddlePattern.verticalStripes,
    ),
    SaddleSpec(number: 7, jacket: green, numeral: red),
    SaddleSpec(
      number: 8,
      jacket: yellow,
      numeral: white,
      pattern: SaddlePattern.halvedYellowBlack,
    ),
  ];

  /// Spec for runner [number] (1..8). Out-of-range numbers wrap around.
  static SaddleSpec of(int number) => all[(number - 1) % all.length];

  /// A single colour that represents the cloth (for small accents).
  Color get accent => switch (pattern) {
    SaddlePattern.solid => jacket,
    SaddlePattern.verticalStripes => black,
    SaddlePattern.halvedYellowBlack => yellow,
  };
}

enum SaddlePattern { solid, verticalStripes, halvedYellowBlack }

/// A greyhound/horse saddle cloth with its trap colours and numeral.
///
/// Sizes itself to its constraints (defaults to a 4:3 tile); pass [size] for a
/// fixed size.
class SaddleCloth extends StatelessWidget {
  const SaddleCloth({
    super.key,
    required this.number,
    this.size,
    this.borderWidth = 3,
    this.borderRadius = 6,
  });

  final int number;
  final Size? size;
  final double borderWidth;
  final double borderRadius;

  @override
  Widget build(BuildContext context) {
    final painter = CustomPaint(
      painter: SaddleClothPainter(
        spec: SaddleSpec.of(number),
        borderWidth: borderWidth,
        borderRadius: borderRadius,
      ),
      child: const SizedBox.expand(),
    );
    return Semantics(
      label: 'Trap $number',
      child: size != null
          ? SizedBox.fromSize(size: size, child: painter)
          : AspectRatio(aspectRatio: 4 / 3, child: painter),
    );
  }
}

class SaddleClothPainter extends CustomPainter {
  SaddleClothPainter({
    required this.spec,
    this.borderWidth = 3,
    this.borderRadius = 6,
  });

  final SaddleSpec spec;
  final double borderWidth;
  final double borderRadius;

  static const _ink = Color(0xFF111111);

  @override
  void paint(Canvas canvas, Size size) {
    final rect = Offset.zero & size;
    final rrect = RRect.fromRectAndRadius(rect, Radius.circular(borderRadius));
    canvas.save();
    canvas.clipRRect(rrect);

    final fill = Paint()..style = PaintingStyle.fill;
    Rect numeralArea = rect;

    switch (spec.pattern) {
      case SaddlePattern.solid:
        canvas.drawRect(rect, fill..color = spec.jacket);
      case SaddlePattern.verticalStripes:
        const stripes = 6;
        final w = size.width / stripes;
        for (var i = 0; i < stripes; i++) {
          fill.color = i.isEven ? SaddleSpec.black : SaddleSpec.white;
          canvas.drawRect(Rect.fromLTWH(i * w, 0, w + 0.5, size.height), fill);
        }
      case SaddlePattern.halvedYellowBlack:
        final half = size.width / 2;
        canvas.drawRect(
          Rect.fromLTWH(0, 0, half, size.height),
          fill..color = SaddleSpec.yellow,
        );
        canvas.drawRect(
          Rect.fromLTWH(half, 0, size.width - half, size.height),
          fill..color = SaddleSpec.black,
        );
    }

    _paintNumeral(canvas, numeralArea, size);
    canvas.restore();

    if (borderWidth > 0) {
      final border = Paint()
        ..style = PaintingStyle.stroke
        ..strokeWidth = borderWidth
        ..color = _ink;
      canvas.drawRRect(rrect.deflate(borderWidth / 2), border);
    }
  }

  void _paintNumeral(Canvas canvas, Rect area, Size full) {
    final fontSize = (full.height * 0.72).clamp(8.0, 400.0);
    final text = '${spec.number}';
    final style = TextStyle(
      fontSize: fontSize,
      fontWeight: FontWeight.w900,
      height: 1.0,
    );

    // An outline keeps the numeral legible across stripes / both halves.
    if (spec.pattern != SaddlePattern.solid) {
      final outline = TextPainter(
        text: TextSpan(
          text: text,
          style: style.copyWith(
            foreground: Paint()
              ..style = PaintingStyle.stroke
              ..strokeWidth = (fontSize * 0.08).clamp(1.0, 8.0)
              ..strokeJoin = StrokeJoin.round
              ..color = spec.pattern == SaddlePattern.halvedYellowBlack
                  ? SaddleSpec.black
                  : SaddleSpec.white,
          ),
        ),
        textDirection: TextDirection.ltr,
      )..layout();
      outline.paint(canvas, _centre(area, outline.size));
    }

    final tp = TextPainter(
      text: TextSpan(
        text: text,
        style: style.copyWith(color: spec.numeral),
      ),
      textDirection: TextDirection.ltr,
    )..layout();
    tp.paint(canvas, _centre(area, tp.size));
  }

  Offset _centre(Rect area, Size s) => Offset(
    area.left + (area.width - s.width) / 2,
    area.top + (area.height - s.height) / 2,
  );

  @override
  bool shouldRepaint(SaddleClothPainter old) =>
      old.spec.number != spec.number ||
      old.borderWidth != borderWidth ||
      old.borderRadius != borderRadius;
}
