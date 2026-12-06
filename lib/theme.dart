import 'package:material_ui/material_ui.dart';

import 'api/models.dart';

/// Brand palette: flat, loud, high contrast.
abstract final class RN {
  static const paper = Color(0xFFFFF8EC);
  static const ink = Color(0xFF111111);
  static const red = Color(0xFFFF2E2E);
  static const yellow = Color(0xFFFFD400);
  static const white = Color(0xFFFFFFFF);
  static const green = Color(0xFF1E9E3A);
  static const blue = Color(0xFF0050D0);
  static const grey = Color(0xFFBDB6A8);

  static const borderWidth = 3.0;
  static const shadowOffset = Offset(4, 4);
  static const radius = BorderRadius.all(Radius.circular(6));

  /// Hard offset shadow, no blur.
  static List<BoxShadow> hardShadow([Offset offset = shadowOffset]) => [
    BoxShadow(color: ink, offset: offset, blurRadius: 0),
  ];

  static BoxDecoration block(Color color, {bool shadow = true}) =>
      BoxDecoration(
        color: color,
        borderRadius: radius,
        border: Border.all(color: ink, width: borderWidth),
        boxShadow: shadow ? hardShadow() : null,
      );

  static Color phaseColor(Phase phase) => switch (phase) {
    Phase.welcome => white,
    Phase.betting => green,
    Phase.closed => yellow,
    Phase.racing => red,
    Phase.result => blue,
    Phase.finale => ink,
  };

  static Color onColor(Color c) => c.computeLuminance() > 0.4 ? ink : white;
}

ThemeData buildTheme() {
  const scheme = ColorScheme(
    brightness: Brightness.light,
    primary: RN.red,
    onPrimary: RN.white,
    secondary: RN.yellow,
    onSecondary: RN.ink,
    tertiary: RN.blue,
    onTertiary: RN.white,
    error: RN.red,
    onError: RN.white,
    surface: RN.paper,
    onSurface: RN.ink,
    surfaceContainerHighest: RN.white,
    outline: RN.ink,
  );

  final base = ThemeData(
    useMaterial3: true,
    colorScheme: scheme,
    scaffoldBackgroundColor: RN.paper,
    splashFactory: NoSplash.splashFactory,
    visualDensity: VisualDensity.standard,
    materialTapTargetSize: MaterialTapTargetSize.padded,
  );

  final text = base.textTheme.apply(bodyColor: RN.ink, displayColor: RN.ink);
  TextStyle? heavy(TextStyle? s, {double ls = -0.5}) =>
      s?.copyWith(fontWeight: FontWeight.w900, letterSpacing: ls, height: 1.05);

  const hardShape = RoundedRectangleBorder(
    borderRadius: RN.radius,
    side: BorderSide(color: RN.ink, width: RN.borderWidth),
  );

  return base.copyWith(
    textTheme: text.copyWith(
      displayLarge: heavy(text.displayLarge, ls: -2),
      displayMedium: heavy(text.displayMedium, ls: -1.5),
      displaySmall: heavy(text.displaySmall, ls: -1),
      headlineLarge: heavy(text.headlineLarge),
      headlineMedium: heavy(text.headlineMedium),
      headlineSmall: heavy(text.headlineSmall),
      titleLarge: heavy(text.titleLarge, ls: 0),
      titleMedium: text.titleMedium?.copyWith(fontWeight: FontWeight.w800),
      labelLarge: text.labelLarge?.copyWith(
        fontWeight: FontWeight.w900,
        letterSpacing: 0.5,
      ),
      bodyLarge: text.bodyLarge?.copyWith(fontWeight: FontWeight.w600),
      bodyMedium: text.bodyMedium?.copyWith(fontWeight: FontWeight.w600),
    ),
    appBarTheme: const AppBarTheme(
      backgroundColor: RN.ink,
      foregroundColor: RN.white,
      elevation: 0,
      scrolledUnderElevation: 0,
      centerTitle: false,
      titleTextStyle: TextStyle(
        fontSize: 22,
        fontWeight: FontWeight.w900,
        color: RN.white,
      ),
    ),
    dialogTheme: const DialogThemeData(
      backgroundColor: RN.paper,
      elevation: 0,
      shape: hardShape,
      titleTextStyle: TextStyle(
        fontSize: 24,
        fontWeight: FontWeight.w900,
        color: RN.ink,
      ),
      contentTextStyle: TextStyle(
        fontSize: 17,
        fontWeight: FontWeight.w600,
        color: RN.ink,
      ),
    ),
    snackBarTheme: const SnackBarThemeData(
      backgroundColor: RN.ink,
      actionTextColor: RN.yellow,
      contentTextStyle: TextStyle(
        fontSize: 17,
        fontWeight: FontWeight.w800,
        color: RN.white,
      ),
      behavior: SnackBarBehavior.floating,
      elevation: 0,
      shape: RoundedRectangleBorder(borderRadius: RN.radius),
    ),
    popupMenuTheme: const PopupMenuThemeData(
      color: RN.paper,
      elevation: 0,
      shape: hardShape,
      textStyle: TextStyle(
        fontSize: 17,
        fontWeight: FontWeight.w800,
        color: RN.ink,
      ),
    ),
    inputDecorationTheme: const InputDecorationTheme(
      filled: true,
      fillColor: RN.white,
      contentPadding: EdgeInsets.symmetric(horizontal: 16, vertical: 18),
      labelStyle: TextStyle(fontWeight: FontWeight.w800, color: RN.ink),
      floatingLabelStyle: TextStyle(fontWeight: FontWeight.w900, color: RN.ink),
      border: OutlineInputBorder(
        borderRadius: RN.radius,
        borderSide: BorderSide(color: RN.ink, width: RN.borderWidth),
      ),
      enabledBorder: OutlineInputBorder(
        borderRadius: RN.radius,
        borderSide: BorderSide(color: RN.ink, width: RN.borderWidth),
      ),
      focusedBorder: OutlineInputBorder(
        borderRadius: RN.radius,
        borderSide: BorderSide(color: RN.red, width: RN.borderWidth + 1),
      ),
    ),
    textButtonTheme: TextButtonThemeData(
      style: TextButton.styleFrom(
        foregroundColor: RN.ink,
        textStyle: const TextStyle(fontSize: 17, fontWeight: FontWeight.w900),
        minimumSize: const Size(64, 48),
      ),
    ),
    progressIndicatorTheme: const ProgressIndicatorThemeData(color: RN.red),
    dividerTheme: const DividerThemeData(color: RN.ink, thickness: 2),
  );
}
