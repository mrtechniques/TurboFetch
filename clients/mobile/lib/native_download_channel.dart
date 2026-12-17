import 'package:flutter/services.dart';

/// Platform channel bridge between Flutter Mobile UI and native Kotlin
/// ForegroundService / WorkManager download scheduler.
class NativeDownloadChannel {
  static const MethodChannel _channel = MethodChannel('com.turbofetch.mobile/engine');
  static const EventChannel _telemetryStream = EventChannel('com.turbofetch.mobile/telemetry');
  static const EventChannel _chunkStream = EventChannel('com.turbofetch.mobile/chunks');

  Stream<Map<String, dynamic>> get metricsEvents =>
      _telemetryStream.receiveBroadcastStream().map((event) => Map<String, dynamic>.from(event as Map));

  Stream<Map<String, dynamic>> get chunkEvents =>
      _chunkStream.receiveBroadcastStream().map((event) => Map<String, dynamic>.from(event as Map));

  Future<void> startNativeDownload({
    required String jobId,
    required String url,
    required String filename,
    required String profile,
    String chunkMode = 'automatic',
    int requestedChunks = 4,
    String chunkSizeMode = 'automatic',
    int manualChunkSizeKb = 1024,
    int maxRetries = 5,
    int connectionTimeoutSeconds = 15,
    int speedLimitKbps = 0,
    bool autoAdjustConnections = true,
    String priority = 'normal',
    String? category,
    String duplicatePolicy = 'rename',
  }) async {
    await _channel.invokeMethod('startDownload', {
      'jobId': jobId,
      'url': url,
      'filename': filename,
      'profile': profile,
      'chunkMode': chunkMode,
      'requestedChunks': requestedChunks,
      'chunkSizeMode': chunkSizeMode,
      'manualChunkSizeKb': manualChunkSizeKb,
      'maxRetries': maxRetries,
      'connectionTimeoutSeconds': connectionTimeoutSeconds,
      'speedLimitKbps': speedLimitKbps,
      'autoAdjustConnections': autoAdjustConnections,
      'priority': priority,
      if (category != null) 'category': category,
      'duplicatePolicy': duplicatePolicy,
    });
  }

  Future<void> updateActiveConfig({
    required String jobId,
    String? chunkMode,
    int? requestedChunks,
    int? speedLimitKbps,
    int? maxRetries,
    String? priority,
  }) async {
    await _channel.invokeMethod('updateConfig', {
      'jobId': jobId,
      if (chunkMode != null) 'chunkMode': chunkMode,
      if (requestedChunks != null) 'requestedChunks': requestedChunks,
      if (speedLimitKbps != null) 'speedLimitKbps': speedLimitKbps,
      if (maxRetries != null) 'maxRetries': maxRetries,
      if (priority != null) 'priority': priority,
    });
  }

  Future<void> setNetworkPreferences({
    required bool wifiOnly,
    required bool allowMobileData,
    required bool pauseOnMetered,
    required bool backgroundExecution,
  }) async {
    await _channel.invokeMethod('setNetworkPreferences', {
      'wifiOnly': wifiOnly,
      'allowMobileData': allowMobileData,
      'pauseOnMetered': pauseOnMetered,
      'backgroundExecution': backgroundExecution,
    });
  }

  Future<Map<String, dynamic>> getNetworkStatus() async {
    final result = await _channel.invokeMethod<Map>('getNetworkStatus');
    return result != null ? Map<String, dynamic>.from(result) : {'networkType': 'unknown'};
  }

  Future<void> pauseNativeDownload(String jobId) async {
    await _channel.invokeMethod('pauseDownload', {'jobId': jobId});
  }

  Future<void> resumeNativeDownload(String jobId) async {
    await _channel.invokeMethod('resumeDownload', {'jobId': jobId});
  }

  Future<void> retryFailedChunks(String jobId) async {
    await _channel.invokeMethod('retryFailedChunks', {'jobId': jobId});
  }
}
