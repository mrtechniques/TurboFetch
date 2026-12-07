import 'dart:convert';
import 'dart:io';
import 'package:http/http.dart' as http;

/// Local IPC client connecting Flutter Windows Desktop to the local Python
/// `turbofetch_core.ipc_server` process over loopback 127.0.0.1:47820.
class LocalPythonEngineBridge {
  LocalPythonEngineBridge({
    this.baseUrl = 'http://127.0.0.1:47820',
    required this.ipcToken,
  });

  final String baseUrl;
  final String ipcToken;
  Process? _engineProcess;

  Future<void> ensureLocalEngineStarted(String pythonExecutable, String engineRoot) async {
    try {
      final res = await http.get(Uri.parse('$baseUrl/health')).timeout(const Duration(seconds: 2));
      if (res.statusCode == 200) return;
    } catch (_) {
      // Spawn local Python engine as an isolated child process on Windows
      _engineProcess = await Process.start(
        pythonExecutable,
        ['-m', 'turbofetch_core.ipc_server'],
        workingDirectory: engineRoot,
        environment: {'TURBOFETCH_IPC_TOKEN': ipcToken},
      );
    }
  }

  Future<Map<String, dynamic>> enqueueDownload({
    required String url,
    required String filename,
    required String destinationDir,
    required String profile,
  }) async {
    final response = await http.post(
      Uri.parse('$baseUrl/jobs'),
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer $ipcToken',
      },
      body: jsonEncode({
        'url': url,
        'filename': filename,
        'destination_dir': destinationDir,
        'profile': profile,
      }),
    );
    return jsonDecode(response.body) as Map<String, dynamic>;
  }

  void dispose() {
    _engineProcess?.kill();
  }
}
