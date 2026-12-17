import 'dart:convert';
import 'dart:io';
import 'package:http/http.dart' as http;

/// Structured telemetry contract matching Python `DownloadMetricsEvent` and Android Kotlin service.
class DownloadMetricsEvent {
  DownloadMetricsEvent({
    required this.downloadId,
    required this.timestamp,
    required this.downloadedBytes,
    this.totalBytes,
    required this.instantaneousSpeedBps,
    required this.smoothedSpeedBps,
    required this.averageSpeedBps,
    required this.peakSpeedBps,
    this.etaSeconds,
    required this.activeElapsedSeconds,
    required this.wallClockSeconds,
    required this.activeConnections,
    required this.configuredChunks,
    required this.status,
    required this.healthStatus,
    this.errors = const [],
  });

  final String downloadId;
  final double timestamp;
  final int downloadedBytes;
  final int? totalBytes;
  final double instantaneousSpeedBps;
  final double smoothedSpeedBps;
  final double averageSpeedBps;
  final double peakSpeedBps;
  final double? etaSeconds;
  final double activeElapsedSeconds;
  final double wallClockSeconds;
  final int activeConnections;
  final int configuredChunks;
  final String status;
  final String healthStatus;
  final List<String> errors;
}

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

  Map<String, String> get _authHeaders => {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer $ipcToken',
      };

  Future<void> ensureLocalEngineStarted(String pythonExecutable, String engineRoot) async {
    try {
      final res = await http.get(Uri.parse('$baseUrl/health')).timeout(const Duration(seconds: 2));
      if (res.statusCode == 200) return;
    } catch (_) {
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
    String chunkMode = 'automatic',
    int requestedChunks = 8,
    String chunkSizeMode = 'automatic',
    int manualChunkSizeKb = 1024,
    int maxRetries = 5,
    int connectionTimeoutSeconds = 15,
    int speedLimitKbps = 0,
    bool autoAdjustConnections = true,
    String priority = 'normal',
    String? category,
    String duplicateAction = 'ask',
  }) async {
    final response = await http.post(
      Uri.parse('$baseUrl/jobs'),
      headers: _authHeaders,
      body: jsonEncode({
        'url': url,
        'filename': filename,
        'destination_dir': destinationDir,
        'profile': profile,
        'chunk_mode': chunkMode,
        'requested_chunks': requestedChunks,
        'chunk_size_mode': chunkSizeMode,
        'manual_chunk_size_kb': manualChunkSizeKb,
        'max_retries': maxRetries,
        'connection_timeout_seconds': connectionTimeoutSeconds,
        'speed_limit_kbps': speedLimitKbps,
        'auto_adjust_connections': autoAdjustConnections,
        'priority': priority,
        if (category != null) 'category': category,
        'duplicate_action': duplicateAction,
      }),
    );
    return jsonDecode(response.body) as Map<String, dynamic>;
  }

  Future<Map<String, dynamic>> updateActiveConfig(
    String jobId, {
    String? chunkMode,
    int? requestedChunks,
    int? speedLimitKbps,
    int? maxRetries,
    int? connectionTimeoutSeconds,
    bool? autoAdjustConnections,
    String? priority,
  }) async {
    final response = await http.patch(
      Uri.parse('$baseUrl/jobs/$jobId/config'),
      headers: _authHeaders,
      body: jsonEncode({
        if (chunkMode != null) 'chunk_mode': chunkMode,
        if (requestedChunks != null) 'requested_chunks': requestedChunks,
        if (speedLimitKbps != null) 'speed_limit_kbps': speedLimitKbps,
        if (maxRetries != null) 'max_retries': maxRetries,
        if (connectionTimeoutSeconds != null) 'connection_timeout_seconds': connectionTimeoutSeconds,
        if (autoAdjustConnections != null) 'auto_adjust_connections': autoAdjustConnections,
        if (priority != null) 'priority': priority,
      }),
    );
    return jsonDecode(response.body) as Map<String, dynamic>;
  }

  Future<void> reorderQueue(List<String> orderedIds) async {
    await http.post(
      Uri.parse('$baseUrl/jobs/reorder'),
      headers: _authHeaders,
      body: jsonEncode({'ordered_ids': orderedIds}),
    );
  }

  Future<void> queueAction(String action) async {
    await http.post(
      Uri.parse('$baseUrl/queue/action'),
      headers: _authHeaders,
      body: jsonEncode({'action': action}),
    );
  }

  Future<void> updateEngineSettings(Map<String, dynamic> settings) async {
    await http.patch(
      Uri.parse('$baseUrl/settings'),
      headers: _authHeaders,
      body: jsonEncode(settings),
    );
  }

  Future<void> resolveDuplicate(String jobId, String action) async {
    await http.post(
      Uri.parse('$baseUrl/jobs/$jobId/duplicate-resolve'),
      headers: _authHeaders,
      body: jsonEncode({'action': action}),
    );
  }

  Future<void> undoOrganization(String jobId) async {
    await http.post(
      Uri.parse('$baseUrl/jobs/$jobId/undo-organize'),
      headers: {'Authorization': 'Bearer $ipcToken'},
    );
  }

  Future<void> retryFailedChunks(String jobId) async {
    await http.post(
      Uri.parse('$baseUrl/jobs/$jobId/retry-chunks'),
      headers: {'Authorization': 'Bearer $ipcToken'},
    );
  }

  void dispose() {
    _engineProcess?.kill();
  }
}
