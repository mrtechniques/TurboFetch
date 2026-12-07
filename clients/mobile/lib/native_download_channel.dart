import 'package:flutter/services.dart';

/// Platform channel bridge between Flutter Mobile UI and native Kotlin
/// ForegroundService / WorkManager download scheduler.
class NativeDownloadChannel {
  static const MethodChannel _channel = MethodChannel('com.turbofetch.mobile/engine');

  Future<void> startNativeDownload({
    required String jobId,
    required String url,
    required String filename,
    required String profile,
  }) async {
    await _channel.invokeMethod('startDownload', {
      'jobId': jobId,
      'url': url,
      'filename': filename,
      'profile': profile,
    });
  }

  Future<void> pauseNativeDownload(String jobId) async {
    await _channel.invokeMethod('pauseDownload', {'jobId': jobId});
  }

  Future<void> resumeNativeDownload(String jobId) async {
    await _channel.invokeMethod('resumeDownload', {'jobId': jobId});
  }
}
