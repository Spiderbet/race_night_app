import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:intl/intl.dart';
import 'package:senraise_printer/senraise_printer.dart';

import '../api/models.dart';
import '../api/money.dart';

/// Everything that goes on one printed ticket.
class TicketData {
  const TicketData({
    required this.raceOrder,
    required this.raceName,
    required this.runnerNumber,
    required this.runnerName,
    required this.stake,
    required this.ticketNo,
    required this.createdAt,
    this.reprint = false,
  });

  final int raceOrder;
  final String raceName;
  final int runnerNumber;
  final String runnerName;
  final int stake;
  final int ticketNo;
  final DateTime createdAt;
  final bool reprint;

  /// One [TicketData] per bet returned by `POST /api/bets`.
  /// The fallbacks are used if the response omits race / runner details.
  static List<TicketData> fromSale(
    PlaceBetResult sale, {
    String fallbackRaceName = '',
    String fallbackRunnerName = '',
    int? fallbackRaceOrder,
  }) =>
      [
        for (final bet in sale.tickets)
          TicketData(
            raceOrder: sale.raceOrder > 0
                ? sale.raceOrder
                : (fallbackRaceOrder ?? sale.raceOrder),
            raceName: sale.raceName.isNotEmpty ? sale.raceName : fallbackRaceName,
            runnerNumber: bet.runner,
            runnerName:
                sale.runnerName.isNotEmpty ? sale.runnerName : fallbackRunnerName,
            stake: bet.stake,
            ticketNo: bet.ticketNo,
            createdAt: bet.createdAt,
          ),
      ];

  TicketData asReprint() => TicketData(
        raceOrder: raceOrder,
        raceName: raceName,
        runnerNumber: runnerNumber,
        runnerName: runnerName,
        stake: stake,
        ticketNo: ticketNo,
        createdAt: createdAt,
        reprint: true,
      );
}

/// A single printer instruction; the layout is built as data so it can be
/// unit tested without a printer.
sealed class PrintOp {
  const PrintOp();
}

class AlignOp extends PrintOp {
  const AlignOp(this.alignment);

  /// 0 = left, 1 = centre, 2 = right (Senraise convention).
  final int alignment;
}

class LogoOp extends PrintOp {
  const LogoOp();
}

class BoldOp extends PrintOp {
  const BoldOp(this.bold);
  final bool bold;
}

class SizeOp extends PrintOp {
  const SizeOp(this.size);
  final double size;
}

class TextOp extends PrintOp {
  const TextOp(this.text);
  final String text;
}

/// Ticket layout for a 58 mm (384 dot) thermal roll.
List<PrintOp> buildTicketLayout(TicketData t) {
  final when = DateFormat('EEE d MMM yyyy  HH:mm').format(t.createdAt);
  return [
    const AlignOp(1),
    const LogoOp(),
    const BoldOp(true),
    const SizeOp(40),
    TextOp('\nRACE ${t.raceOrder}\n'),
    if (t.raceName.isNotEmpty) ...[
      const SizeOp(28),
      TextOp('${t.raceName}\n'),
    ],
    const SizeOp(24),
    const TextOp('--------------------------------\n'),
    const SizeOp(52),
    TextOp('#${t.runnerNumber} ${t.runnerName}'.trimRight()),
    const TextOp('\n'),
    const SizeOp(34),
    TextOp('${formatPence(t.stake, forcePence: true)} to WIN\n'),
    const SizeOp(24),
    const TextOp('--------------------------------\n'),
    const BoldOp(false),
    const SizeOp(28),
    TextOp('Ticket ${t.ticketNo}\n'),
    const SizeOp(22),
    TextOp('$when\n'),
    if (t.reprint) ...[
      const BoldOp(true),
      const TextOp('** REPRINT **\n'),
      const BoldOp(false),
    ],
    const SizeOp(18),
    const TextOp('\nKeep this ticket.\nWinners paid on presentation.\n'),
    // Feed past the tear bar.
    const TextOp('\n\n\n\n'),
  ];
}

/// Prints tickets on the built-in Senraise printer.
///
/// Every call is wrapped in a timeout and try/catch: on phones without the
/// Senraise print service the plugin either throws or never answers, and the
/// app must keep selling regardless.
class TicketPrinter {
  TicketPrinter({SenraisePrinter? printer, this.logoAsset = 'images/img.png'})
      : _printer = printer ?? SenraisePrinter();

  final SenraisePrinter _printer;
  final String logoAsset;
  Uint8List? _logo;
  Future<void> _queue = Future.value();

  static const _opTimeout = Duration(seconds: 4);

  /// Tickets of the most recent sale, for "Reprint last".
  List<TicketData> lastPrinted = const [];

  /// Prints [tickets] one after another. Jobs are queued so two quick sales
  /// never interleave. Returns false if anything failed.
  Future<bool> printTickets(List<TicketData> tickets,
      {bool remember = true}) {
    if (remember && tickets.isNotEmpty) lastPrinted = tickets;
    final completer = Completer<bool>();
    _queue = _queue.then((_) async {
      var ok = true;
      for (final t in tickets) {
        if (!await _printOne(t)) {
          ok = false;
          break; // printer is unavailable: don't wait out every timeout
        }
      }
      completer.complete(ok);
    });
    return completer.future;
  }

  Future<bool> reprintLast() => lastPrinted.isEmpty
      ? Future.value(false)
      : printTickets([for (final t in lastPrinted) t.asReprint()],
          remember: false);

  Future<bool> _printOne(TicketData t) async {
    try {
      for (final op in buildTicketLayout(t)) {
        await _run(op).timeout(_opTimeout);
      }
      return true;
    } catch (e) {
      debugPrint('Ticket print failed: $e');
      return false;
    }
  }

  Future<void> _run(PrintOp op) async {
    switch (op) {
      case AlignOp(:final alignment):
        await _printer.setAlignment(alignment);
      case LogoOp():
        _logo ??= (await rootBundle.load(logoAsset)).buffer.asUint8List();
        await _printer.printPic(_logo!);
      case BoldOp(:final bold):
        await _printer.setTextBold(bold);
      case SizeOp(:final size):
        await _printer.setTextSize(size);
      case TextOp(:final text):
        await _printer.printText(text);
    }
  }
}
