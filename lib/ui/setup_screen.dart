import 'package:material_ui/material_ui.dart';

import '../config.dart';

import '../api/api_client.dart';
import '../app_controller.dart';
import '../theme.dart';
import 'widgets/chunky.dart';
import 'widgets/saddle_cloth.dart';

/// Server address + admin password. Shown on first launch and after any 401.
class SetupScreen extends StatefulWidget {
  const SetupScreen({super.key, required this.controller});

  final AppController controller;

  @override
  State<SetupScreen> createState() => _SetupScreenState();
}

class _SetupScreenState extends State<SetupScreen> {
  late final TextEditingController _url = TextEditingController(
    text: widget.controller.session.baseUrl.isNotEmpty
        ? widget.controller.session.baseUrl
        : defaultServerUrl,
  );
  final _password = TextEditingController();
  bool _busy = false;
  bool _obscure = true;
  String? _error;

  @override
  void dispose() {
    _url.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final url = _url.text.trim();
    final password = _password.text;
    if (url.isEmpty) {
      setState(
        () => _error = 'Enter the server address, e.g. https://xyz.run.app',
      );
      return;
    }
    if (Uri.tryParse(normalizeBaseUrl(url))?.host.isEmpty ?? true) {
      setState(() => _error = 'That server address does not look right.');
      return;
    }
    if (password.isEmpty) {
      setState(() => _error = 'Enter the admin password.');
      return;
    }
    FocusScope.of(context).unfocus();
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await widget.controller.login(url, password);
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(
        () => _error = e.isUnauthorized
            ? 'Wrong password.'
            : e.statusCode == 404
            ? 'No Race Night server at that address (404).'
            : e.message,
      );
    } on NetworkException catch (e) {
      if (!mounted) return;
      setState(() => _error = e.toString());
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = 'Login failed: $e');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final notice = widget.controller.notice;
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(20),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 480),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  _ClothStrip(),
                  const SizedBox(height: 20),
                  Container(
                    decoration: RN.block(RN.white),
                    padding: const EdgeInsets.all(12),
                    child: Image.asset(
                      'images/img.png',
                      height: 110,
                      fit: BoxFit.contain,
                    ),
                  ),
                  const SizedBox(height: 20),
                  Text(
                    'POS SETUP',
                    style: Theme.of(context).textTheme.displaySmall,
                  ),
                  const SizedBox(height: 4),
                  const Text(
                    'Connect this till to the Race Night server. '
                    'Enter the admin password to start selling.',
                  ),
                  if (notice != null) ...[
                    const SizedBox(height: 16),
                    _Banner(text: notice, color: RN.yellow),
                  ],
                  const SizedBox(height: 20),
                  TextField(
                    controller: _url,
                    enabled: !_busy,
                    keyboardType: TextInputType.url,
                    autocorrect: false,
                    textInputAction: TextInputAction.next,
                    style: const TextStyle(
                      fontSize: 18,
                      fontWeight: FontWeight.w800,
                    ),
                    decoration: const InputDecoration(
                      labelText: 'Server address',
                      hintText: 'https://xyz.run.app',
                    ),
                  ),
                  const SizedBox(height: 16),
                  TextField(
                    controller: _password,
                    enabled: !_busy,
                    obscureText: _obscure,
                    autocorrect: false,
                    enableSuggestions: false,
                    textInputAction: TextInputAction.go,
                    onSubmitted: (_) => _submit(),
                    style: const TextStyle(
                      fontSize: 18,
                      fontWeight: FontWeight.w800,
                    ),
                    decoration: InputDecoration(
                      labelText: 'Admin password',
                      suffixIcon: IconButton(
                        tooltip: _obscure ? 'Show password' : 'Hide password',
                        icon: Icon(
                          _obscure ? Icons.visibility : Icons.visibility_off,
                        ),
                        onPressed: () => setState(() => _obscure = !_obscure),
                      ),
                    ),
                  ),
                  if (_error != null) ...[
                    const SizedBox(height: 16),
                    _Banner(text: _error!, color: RN.red),
                  ],
                  const SizedBox(height: 24),
                  ChunkyButton(
                    color: RN.red,
                    minHeight: 64,
                    onPressed: _busy ? null : _submit,
                    child: _busy
                        ? const SizedBox(
                            width: 26,
                            height: 26,
                            child: CircularProgressIndicator(
                              strokeWidth: 4,
                              color: RN.ink,
                            ),
                          )
                        : const Text('CONNECT', style: TextStyle(fontSize: 22)),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _Banner extends StatelessWidget {
  const _Banner({required this.text, required this.color});
  final String text;
  final Color color;

  @override
  Widget build(BuildContext context) => Container(
    padding: const EdgeInsets.all(12),
    decoration: RN.block(color, shadow: false),
    child: Text(
      text,
      style: TextStyle(
        color: RN.onColor(color),
        fontWeight: FontWeight.w800,
        fontSize: 16,
      ),
    ),
  );
}

class _ClothStrip extends StatelessWidget {
  @override
  Widget build(BuildContext context) => SizedBox(
    height: 34,
    child: Row(
      children: [
        for (var i = 1; i <= 8; i++) ...[
          Expanded(child: SaddleCloth(number: i, borderWidth: 2)),
          if (i < 8) const SizedBox(width: 4),
        ],
      ],
    ),
  );
}
