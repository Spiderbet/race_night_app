/// Money helpers. The API works in integer pence everywhere.
library;

/// Formats [pence] as pounds: `£12` when whole, `£12.50` otherwise.
///
/// With [forcePence] the pence are always shown (`£1.00`), which is what the
/// printed ticket uses.
String formatPence(int pence, {bool forcePence = false}) {
  final negative = pence < 0;
  final abs = pence.abs();
  final pounds = abs ~/ 100;
  final rem = abs % 100;
  final body = (rem == 0 && !forcePence)
      ? '£$pounds'
      : '£$pounds.${rem.toString().padLeft(2, '0')}';
  return negative ? '-$body' : body;
}
