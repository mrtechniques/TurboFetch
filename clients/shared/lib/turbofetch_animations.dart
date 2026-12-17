import 'dart:math' as math;
import 'package:flutter/material.dart';
import '../turbofetch_theme.dart';

/// All 12 engine-driven TurboFetch download animation states.
enum TurboFetchAnimState {
  initializing,
  connecting,
  downloading,
  chunkDownloading,
  retrying,
  paused,
  resuming,
  verifying,
  merging,
  completed,
  failed,
  cancelled,
}

/// Chunk execution state mirrored from the engine SQLite/IPC telemetry.
enum TurboFetchChunkVisualState {
  pending,
  connecting,
  downloading,
  retrying,
  paused,
  completed,
  failed,
  cancelled,
}

class TurboFetchChunkSnapshot {
  const TurboFetchChunkSnapshot({
    required this.chunkIndex,
    required this.progress,
    required this.state,
    this.speedBps = 0,
  });

  final int chunkIndex;
  final double progress;
  final TurboFetchChunkVisualState state;
  final double speedBps;
}

/// Maps raw download telemetry strictly to an honest engine state.
/// Never emits COMPLETED before integrity verification succeeds,
/// and never emits MERGING before parallel chunks have finished.
TurboFetchAnimState deriveTurboFetchAnimState({
  required String rawStatus,
  required String verificationStatus,
  required int activeConnections,
  required List<TurboFetchChunkSnapshot> chunks,
  bool hasRecentRetry = false,
  bool isResuming = false,
}) {
  switch (rawStatus) {
    case 'completed':
      final verified = verificationStatus == 'verified_checksum' ||
          verificationStatus == 'local_checksum_only';
      return verified
          ? TurboFetchAnimState.completed
          : TurboFetchAnimState.verifying;
    case 'failed':
      return TurboFetchAnimState.failed;
    case 'cancelled':
      return TurboFetchAnimState.cancelled;
    case 'paused':
      return TurboFetchAnimState.paused;
    case 'queued':
    case 'probing':
      return TurboFetchAnimState.initializing;
    case 'verifying':
      final allChunksDone = chunks.length > 1 &&
          chunks.every((c) => c.state == TurboFetchChunkVisualState.completed);
      return allChunksDone
          ? TurboFetchAnimState.merging
          : TurboFetchAnimState.verifying;
    case 'downloading':
      if (hasRecentRetry ||
          chunks.any((c) => c.state == TurboFetchChunkVisualState.retrying)) {
        return TurboFetchAnimState.retrying;
      }
      if (isResuming) {
        return TurboFetchAnimState.resuming;
      }
      final activeChunks = chunks
          .where((c) =>
              c.state == TurboFetchChunkVisualState.downloading ||
              c.state == TurboFetchChunkVisualState.connecting)
          .length;
      if (activeChunks > 1 || activeConnections > 1) {
        return TurboFetchAnimState.chunkDownloading;
      }
      if (activeChunks == 0 && activeConnections == 0) {
        return TurboFetchAnimState.connecting;
      }
      return TurboFetchAnimState.downloading;
    default:
      return TurboFetchAnimState.initializing;
  }
}

/// Branded TurboFetch transfer pipeline visualizer for Windows Desktop & Android Flutter clients.
/// Automatically respects OS reduced-motion preferences and pauses when app enters background.
class TurboFetchTransferStage extends StatefulWidget {
  const TurboFetchTransferStage({
    super.key,
    required this.state,
    required this.progress,
    required this.activeConnections,
    required this.logicalChunks,
    this.compact = false,
  });

  final TurboFetchAnimState state;
  final double progress;
  final int activeConnections;
  final int logicalChunks;
  final bool compact;

  @override
  State<TurboFetchTransferStage> createState() =>
      _TurboFetchTransferStageState();
}

class _TurboFetchTransferStageState extends State<TurboFetchTransferStage>
    with SingleTickerProviderStateMixin, WidgetsBindingObserver {
  late final AnimationController _controller;
  bool _appActive = true;

  bool get _isDynamicState => switch (widget.state) {
        TurboFetchAnimState.initializing ||
        TurboFetchAnimState.connecting ||
        TurboFetchAnimState.downloading ||
        TurboFetchAnimState.chunkDownloading ||
        TurboFetchAnimState.retrying ||
        TurboFetchAnimState.resuming ||
        TurboFetchAnimState.verifying ||
        TurboFetchAnimState.merging =>
          true,
        TurboFetchAnimState.paused ||
        TurboFetchAnimState.completed ||
        TurboFetchAnimState.failed ||
        TurboFetchAnimState.cancelled =>
          false,
      };

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _controller = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 1600),
    );
    _syncTicker();
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _syncTicker();
  }

  @override
  void didUpdateWidget(covariant TurboFetchTransferStage oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.state != widget.state) {
      _syncTicker();
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _appActive = state == AppLifecycleState.resumed;
    _syncTicker();
  }

  void _syncTicker() {
    final reduceMotion = MediaQuery.maybeDisableAnimationsOf(context) ?? false;
    final shouldRun = _isDynamicState && _appActive && !reduceMotion;
    if (shouldRun) {
      if (!_controller.isAnimating) {
        _controller.repeat();
      }
    } else {
      if (_controller.isAnimating) {
        _controller.stop();
      }
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final reduceMotion = MediaQuery.maybeDisableAnimationsOf(context) ?? false;
    final size = widget.compact ? const Size(48, 48) : const Size(320, 108);

    return AnimatedBuilder(
      animation: _controller,
      builder: (context, _) {
        return CustomPaint(
          size: size,
          painter: _TurboFetchPipelinePainter(
            state: widget.state,
            progress: widget.progress.clamp(0.0, 1.0),
            phase: reduceMotion ? 0.35 : _controller.value,
            isDark: isDark,
            compact: widget.compact,
            activeConnections: widget.activeConnections,
            logicalChunks: widget.logicalChunks,
          ),
        );
      },
    );
  }
}

class _TurboFetchPipelinePainter extends CustomPainter {
  _TurboFetchPipelinePainter({
    required this.state,
    required this.progress,
    required this.phase,
    required this.isDark,
    required this.compact,
    required this.activeConnections,
    required this.logicalChunks,
  });

  final TurboFetchAnimState state;
  final double progress;
  final double phase;
  final bool isDark;
  final bool compact;
  final int activeConnections;
  final int logicalChunks;

  Color get _accentColor => switch (state) {
        TurboFetchAnimState.completed => isDark
            ? TurboFetchColors.successDark
            : TurboFetchColors.successLight,
        TurboFetchAnimState.retrying => isDark
            ? TurboFetchColors.warningDark
            : TurboFetchColors.warningLight,
        TurboFetchAnimState.failed =>
          isDark ? TurboFetchColors.errorDark : TurboFetchColors.errorLight,
        TurboFetchAnimState.paused || TurboFetchAnimState.cancelled =>
          isDark
              ? TurboFetchColors.darkSecondaryText
              : TurboFetchColors.lightSecondaryText,
        _ => isDark ? TurboFetchColors.darkAccent : TurboFetchColors.lightAccent,
      };

  @override
  void paint(Canvas canvas, Size size) {
    final border =
        isDark ? TurboFetchColors.darkBorder : TurboFetchColors.lightBorder;
    final surface =
        isDark ? TurboFetchColors.darkSurface : TurboFetchColors.lightSurface;

    if (compact) {
      _paintCompact(canvas, size, border, surface);
      return;
    }
    _paintDetailed(canvas, size, border, surface);
  }

  void _paintCompact(Canvas canvas, Size size, Color border, Color surface) {
    final center = Offset(size.width / 2, size.height / 2);
    final radius = size.width * 0.39;

    final trackPaint = Paint()
      ..color = border
      ..style = PaintingStyle.stroke
      ..strokeWidth = 3;
    canvas.drawCircle(center, radius, trackPaint);

    final activePaint = Paint()
      ..color = _accentColor
      ..style = PaintingStyle.stroke
      ..strokeCap = StrokeCap.round
      ..strokeWidth = 3;

    final sweep = (state == TurboFetchAnimState.completed)
        ? math.pi * 2
        : math.max(0.18, progress * math.pi * 2);
    final startAngle = (state == TurboFetchAnimState.connecting ||
            state == TurboFetchAnimState.retrying)
        ? (-math.pi / 2 + phase * math.pi * 2)
        : -math.pi / 2;

    canvas.drawArc(
      Rect.fromCircle(center: center, radius: radius),
      startAngle,
      sweep,
      false,
      activePaint,
    );

    // Central file emblem
    final cardRect = RRect.fromRectAndRadius(
      Rect.fromCenter(center: center, width: 16, height: 20),
      const Radius.circular(3),
    );
    canvas.drawRRect(cardRect, Paint()..color = surface);
    canvas.drawRRect(
      cardRect,
      Paint()
        ..color = _accentColor
        ..style = PaintingStyle.stroke
        ..strokeWidth = 1.6,
    );

    // Travelling packet inside compact mark only while actively transferring
    if (state == TurboFetchAnimState.downloading ||
        state == TurboFetchAnimState.chunkDownloading ||
        state == TurboFetchAnimState.resuming) {
      final y = center.dy - 6 + (phase * 12);
      canvas.drawCircle(
        Offset(center.dx, y),
        2.2,
        Paint()..color = _accentColor,
      );
    } else if (state == TurboFetchAnimState.completed) {
      final check = Path()
        ..moveTo(center.dx - 4.5, center.dy + 0.5)
        ..lineTo(center.dx - 1, center.dy + 4)
        ..lineTo(center.dx + 4.8, center.dy - 3.5);
      canvas.drawPath(
        check,
        Paint()
          ..color = _accentColor
          ..style = PaintingStyle.stroke
          ..strokeWidth = 2
          ..strokeCap = StrokeCap.round
          ..strokeJoin = StrokeJoin.round,
      );
    }
  }

  void _paintDetailed(Canvas canvas, Size size, Color border, Color surface) {
    final cy = size.height / 2;
    final origin = Offset(34, cy);
    final vault = Offset(size.width / 2, cy);
    final target = Offset(size.width - 34, cy);

    // Subtle blue accent aura around central vault
    if (state != TurboFetchAnimState.cancelled) {
      canvas.drawCircle(
        vault,
        34,
        Paint()..color = _accentColor.withValues(alpha: 0.09),
      );
    }

    // Stream conduits from origin to vault
    final streamCount = state == TurboFetchAnimState.chunkDownloading ||
            state == TurboFetchAnimState.merging
        ? math.min(4, math.max(2, activeConnections))
        : 1;

    for (var i = 0; i < streamCount; i++) {
      final spread = streamCount == 1 ? 0.0 : (i - (streamCount - 1) / 2) * 14.0;
      final path = Path()
        ..moveTo(origin.dx + 16, origin.dy)
        ..quadraticBezierTo(
          (origin.dx + vault.dx) / 2,
          cy + spread,
          vault.dx - 24,
          vault.dy + spread * 0.35,
        );

      canvas.drawPath(
        path,
        Paint()
          ..color = border
          ..style = PaintingStyle.stroke
          ..strokeWidth = 2,
      );

      final packetsActive = state == TurboFetchAnimState.downloading ||
          state == TurboFetchAnimState.chunkDownloading ||
          state == TurboFetchAnimState.resuming ||
          state == TurboFetchAnimState.merging;

      if (packetsActive) {
        final t = (phase + i * 0.23) % 1.0;
        final pos = _quadPoint(
          Offset(origin.dx + 16, origin.dy),
          Offset((origin.dx + vault.dx) / 2, cy + spread),
          Offset(vault.dx - 24, vault.dy + spread * 0.35),
          t,
        );
        canvas.drawCircle(pos, 3.3, Paint()..color = _accentColor);
      }
    }

    // Vault -> Device conduit
    canvas.drawLine(
      Offset(vault.dx + 24, cy),
      Offset(target.dx - 16, cy),
      Paint()
        ..color = state == TurboFetchAnimState.completed ? _accentColor : border
        ..strokeWidth = 2,
    );

    // Central file vault + progress ring
    canvas.drawCircle(
      vault,
      24,
      Paint()..color = surface,
    );
    canvas.drawCircle(
      vault,
      24,
      Paint()
        ..color = border
        ..style = PaintingStyle.stroke
        ..strokeWidth = 3,
    );
    canvas.drawArc(
      Rect.fromCircle(center: vault, radius: 24),
      -math.pi / 2,
      (state == TurboFetchAnimState.completed ? 1.0 : progress) * math.pi * 2,
      false,
      Paint()
        ..color = _accentColor
        ..style = PaintingStyle.stroke
        ..strokeCap = StrokeCap.round
        ..strokeWidth = 3,
    );

    // Verifying scan sweep inside vault
    if (state == TurboFetchAnimState.verifying) {
      final scanY = vault.dy - 14 + (phase * 28);
      canvas.drawLine(
        Offset(vault.dx - 13, scanY),
        Offset(vault.dx + 13, scanY),
        Paint()
          ..color = _accentColor
          ..strokeWidth = 2,
      );
    }

    // Origin & device nodes
    for (final node in [origin, target]) {
      canvas.drawCircle(node, 14, Paint()..color = surface);
      canvas.drawCircle(
        node,
        14,
        Paint()
          ..color = state == TurboFetchAnimState.completed ? _accentColor : border
          ..style = PaintingStyle.stroke
          ..strokeWidth = 1.6,
      );
    }
  }

  Offset _quadPoint(Offset p0, Offset p1, Offset p2, double t) {
    final u = 1 - t;
    return Offset(
      u * u * p0.dx + 2 * u * t * p1.dx + t * t * p2.dx,
      u * u * p0.dy + 2 * u * t * p1.dy + t * t * p2.dy,
    );
  }

  @override
  bool shouldRepaint(covariant _TurboFetchPipelinePainter oldDelegate) {
    return oldDelegate.state != state ||
        oldDelegate.progress != progress ||
        oldDelegate.phase != phase ||
        oldDelegate.isDark != isDark ||
        oldDelegate.activeConnections != activeConnections ||
        oldDelegate.logicalChunks != logicalChunks;
  }
}

/// Renders one visual stream lane per logical chunk while displaying active
/// network connections separately from logical chunk count.
class TurboFetchChunkStreamsWidget extends StatelessWidget {
  const TurboFetchChunkStreamsWidget({
    super.key,
    required this.chunks,
    required this.activeConnections,
  });

  final List<TurboFetchChunkSnapshot> chunks;
  final int activeConnections;

  @override
  Widget build(BuildContext context) {
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final secondaryText = isDark
        ? TurboFetchColors.darkSecondaryText
        : TurboFetchColors.lightSecondaryText;
    final border =
        isDark ? TurboFetchColors.darkBorder : TurboFetchColors.lightBorder;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Text(
              'Logical chunks: ${chunks.length}',
              style: TextStyle(fontSize: 12, color: secondaryText),
            ),
            Text(
              'Active connections: $activeConnections',
              style: TextStyle(fontSize: 12, color: secondaryText),
            ),
          ],
        ),
        const SizedBox(height: 8),
        ...chunks.map((chunk) {
          final color = switch (chunk.state) {
            TurboFetchChunkVisualState.completed => isDark
                ? TurboFetchColors.successDark
                : TurboFetchColors.successLight,
            TurboFetchChunkVisualState.retrying => isDark
                ? TurboFetchColors.warningDark
                : TurboFetchColors.warningLight,
            TurboFetchChunkVisualState.failed => isDark
                ? TurboFetchColors.errorDark
                : TurboFetchColors.errorLight,
            TurboFetchChunkVisualState.downloading ||
            TurboFetchChunkVisualState.connecting =>
              isDark
                  ? TurboFetchColors.darkAccent
                  : TurboFetchColors.lightAccent,
            TurboFetchChunkVisualState.pending ||
            TurboFetchChunkVisualState.paused ||
            TurboFetchChunkVisualState.cancelled =>
              secondaryText.withValues(alpha: 0.45),
          };
          return Padding(
            padding: const EdgeInsets.only(bottom: 6),
            child: Row(
              children: [
                SizedBox(
                  width: 34,
                  child: Text(
                    '#${chunk.chunkIndex + 1}',
                    style: TextStyle(
                      fontSize: 11,
                      fontWeight: FontWeight.w500,
                      color: secondaryText,
                    ),
                  ),
                ),
                Expanded(
                  child: ClipRRect(
                    borderRadius: BorderRadius.circular(4),
                    child: Container(
                      height: 7,
                      decoration: BoxDecoration(
                        color: border.withValues(alpha: 0.45),
                      ),
                      child: FractionallySizedBox(
                        alignment: Alignment.centerLeft,
                        widthFactor: chunk.progress.clamp(0.0, 1.0),
                        child: Container(color: color),
                      ),
                    ),
                  ),
                ),
                const SizedBox(width: 8),
                SizedBox(
                  width: 68,
                  child: Text(
                    chunk.state.name.toUpperCase(),
                    textAlign: TextAlign.right,
                    style: TextStyle(fontSize: 10, color: secondaryText),
                  ),
                ),
              ],
            ),
          );
        }),
      ],
    );
  }
}
