import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';

import 'app_controller.dart';
import 'theme.dart';
import 'ui/sell_screen.dart';
import 'ui/setup_screen.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  SystemChrome.setSystemUIOverlayStyle(SystemUiOverlayStyle.light);
  final controller = AppController()..init();
  runApp(RaceNightApp(controller: controller));
}

class RaceNightApp extends StatefulWidget {
  const RaceNightApp({super.key, required this.controller});

  final AppController controller;

  @override
  State<RaceNightApp> createState() => _RaceNightAppState();
}

class _RaceNightAppState extends State<RaceNightApp> {
  final _navigatorKey = GlobalKey<NavigatorState>();
  bool _wasLoggedIn = false;

  @override
  void initState() {
    super.initState();
    widget.controller.addListener(_onAuthChanged);
  }

  @override
  void dispose() {
    widget.controller.removeListener(_onAuthChanged);
    super.dispose();
  }

  /// A 401 anywhere drops us back to the setup screen: clear pushed routes
  /// (tickets list, dialogs) so the setup screen is actually visible.
  void _onAuthChanged() {
    final loggedIn = widget.controller.isLoggedIn;
    if (_wasLoggedIn && !loggedIn) {
      _navigatorKey.currentState?.popUntil((r) => r.isFirst);
    }
    _wasLoggedIn = loggedIn;
  }

  @override
  Widget build(BuildContext context) {
    final c = widget.controller;
    return MaterialApp(
      title: 'Race Night POS',
      debugShowCheckedModeBanner: false,
      navigatorKey: _navigatorKey,
      theme: buildTheme(),
      home: ListenableBuilder(
        listenable: c,
        builder: (context, _) {
          if (c.loading) {
            return const Scaffold(
                body: Center(child: CircularProgressIndicator()));
          }
          if (!c.isLoggedIn) {
            return SetupScreen(controller: c);
          }
          return SellScreen(
            key: ValueKey(c.session.token),
            controller: c,
          );
        },
      ),
    );
  }
}
