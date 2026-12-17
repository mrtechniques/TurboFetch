import React from 'react';
import {
  ANIMATION_STATE_META,
  type TurboFetchAnimationState,
} from '../../animations/turbofetchAnimationStates';
import { useMotionEnvironment } from '../../animations/useMotionEnvironment';

interface TurboFetchTransferVisualizerProps {
  state: TurboFetchAnimationState;
  progressPercent: number;
  logicalChunks: number;
  activeConnections: number;
  variant?: 'compact' | 'detailed';
}

export function TurboFetchTransferVisualizer({
  state,
  progressPercent,
  logicalChunks,
  activeConnections,
  variant = 'compact',
}: TurboFetchTransferVisualizerProps) {
  const { shouldAnimate, prefersReducedMotion } = useMotionEnvironment();
  const meta = ANIMATION_STATE_META[state];
  const clampedPct = Math.max(0, Math.min(100, Math.round(progressPercent)));

  const strokeColor =
    meta.tone === 'success'
      ? 'var(--tf-success)'
      : meta.tone === 'error'
        ? 'var(--tf-error)'
        : meta.tone === 'warning'
          ? 'var(--tf-warning)'
          : meta.tone === 'accent'
            ? 'var(--tf-accent)'
            : 'var(--tf-text-secondary)';

  const softHalo =
    meta.tone === 'success'
      ? 'var(--tf-success-soft)'
      : meta.tone === 'error'
        ? 'var(--tf-error-soft)'
        : meta.tone === 'warning'
          ? 'var(--tf-warning-soft)'
          : 'var(--tf-accent-soft)';

  const streamLanes =
    state === 'CHUNK_DOWNLOADING' || state === 'MERGING' || state === 'RESUMING'
      ? Math.max(2, Math.min(6, logicalChunks || 4))
      : 1;

  const isPacketMoving =
    shouldAnimate &&
    (state === 'DOWNLOADING' ||
      state === 'CHUNK_DOWNLOADING' ||
      state === 'RESUMING');

  const ringRadius = 17;
  const ringCirc = 2 * Math.PI * ringRadius;
  const ringOffset = ringCirc - (clampedPct / 100) * ringCirc;

  if (variant === 'compact') {
    return (
      <div
        className={`relative w-12 h-12 rounded-xl border border-[var(--tf-border)] bg-[var(--tf-bg-secondary)] flex items-center justify-center shrink-0 ${
          !shouldAnimate ? 'tf-anim-paused' : ''
        } ${state === 'CANCELLED' ? 'opacity-60' : ''}`}
        title={`${meta.label} · ${clampedPct}%`}
        aria-label={`Transfer animation state: ${meta.label}`}
      >
        <svg viewBox="0 0 44 44" className="w-10 h-10 overflow-visible" aria-hidden="true">
          {/* Subtle accent glow ring */}
          <circle
            cx="22"
            cy="22"
            r={ringRadius}
            fill={softHalo}
            stroke="var(--tf-border)"
            strokeWidth="2"
          />

          {/* Real progress arc */}
          <circle
            cx="22"
            cy="22"
            r={ringRadius}
            fill="none"
            stroke={strokeColor}
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeDasharray={ringCirc}
            strokeDashoffset={ringOffset}
            transform="rotate(-90 22 22)"
            style={{ transition: prefersReducedMotion ? 'none' : 'stroke-dashoffset 220ms ease-out' }}
          />

          {/* State-specific central vector */}
          {state === 'INITIALIZING' && (
            <g className={shouldAnimate ? 'tf-anim-pulse' : ''}>
              <path
                d="M17 14h7l4 4v12a1 1 0 0 1-1 1H17a1 1 0 0 1-1-1V15a1 1 0 0 1 1-1z"
                fill="var(--tf-surface)"
                stroke={strokeColor}
                strokeWidth="1.6"
              />
            </g>
          )}

          {state === 'CONNECTING' && (
            <g>
              <line
                x1="11"
                y1="22"
                x2="33"
                y2="22"
                stroke={strokeColor}
                strokeWidth="1.5"
                strokeDasharray="2.5 2.5"
              />
              <circle cx="13" cy="22" r="2.6" fill={strokeColor} className={shouldAnimate ? 'tf-anim-pulse' : ''} />
              <circle cx="31" cy="22" r="2.6" fill={strokeColor} className={shouldAnimate ? 'tf-anim-pulse' : ''} />
            </g>
          )}

          {(state === 'DOWNLOADING' || state === 'CHUNK_DOWNLOADING' || state === 'RESUMING') && (
            <g>
              {/* Multi-stream or single-stream conduit */}
              {Array.from({ length: Math.min(streamLanes, 3) }).map((_, idx) => {
                const x = streamLanes === 1 ? 22 : 17 + idx * 5;
                return (
                  <line
                    key={idx}
                    x1={x}
                    y1="12"
                    x2={x}
                    y2="25"
                    stroke="var(--tf-border)"
                    strokeWidth="1.4"
                    strokeLinecap="round"
                  />
                );
              })}
              {/* Branded downward transfer chevron + central file */}
              <path
                d="M22 14v11m0 0-3.5-3.5M22 25l3.5-3.5"
                fill="none"
                stroke={strokeColor}
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {isPacketMoving && (
                <circle
                  cx="22"
                  cy="14"
                  r="2.1"
                  fill="var(--tf-accent)"
                  className="tf-anim-scan"
                />
              )}
              <line
                x1="16"
                y1="29"
                x2="28"
                y2="29"
                stroke={strokeColor}
                strokeWidth="2"
                strokeLinecap="round"
              />
            </g>
          )}

          {state === 'RETRYING' && (
            <g className={shouldAnimate ? 'tf-anim-retry' : ''}>
              <path
                d="M28 22a6 6 0 1 1-1.7-4.2"
                fill="none"
                stroke={strokeColor}
                strokeWidth="2"
                strokeLinecap="round"
              />
              <path d="M27.5 14.5v3.6h-3.6" fill="none" stroke={strokeColor} strokeWidth="2" strokeLinecap="round" />
            </g>
          )}

          {state === 'PAUSED' && (
            <g>
              <rect x="17.5" y="16" width="3" height="12" rx="1" fill={strokeColor} />
              <rect x="23.5" y="16" width="3" height="12" rx="1" fill={strokeColor} />
            </g>
          )}

          {state === 'VERIFYING' && (
            <g>
              <path
                d="M17 14h7l3.5 3.5V29a1 1 0 0 1-1 1H17a1 1 0 0 1-1-1V15a1 1 0 0 1 1-1z"
                fill="var(--tf-surface)"
                stroke={strokeColor}
                strokeWidth="1.6"
              />
              <line
                x1="15"
                y1="22"
                x2="29"
                y2="22"
                stroke={strokeColor}
                strokeWidth="2"
                strokeLinecap="round"
                className={shouldAnimate ? 'tf-anim-scan' : ''}
              />
            </g>
          )}

          {state === 'MERGING' && (
            <g>
              <path
                d="M13 16l6 6-6 6M31 16l-6 6 6 6"
                fill="none"
                stroke={strokeColor}
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                className={shouldAnimate ? 'tf-anim-merge' : ''}
              />
              <circle cx="22" cy="22" r="3" fill={strokeColor} />
            </g>
          )}

          {state === 'COMPLETED' && (
            <g>
              {shouldAnimate && (
                <circle
                  cx="22"
                  cy="22"
                  r="14"
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth="1.5"
                  className="tf-anim-ripple"
                />
              )}
              <path
                d="M15.5 22.5l4.2 4.2 8.8-8.8"
                fill="none"
                stroke={strokeColor}
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
                className={shouldAnimate ? 'tf-anim-check' : ''}
              />
            </g>
          )}

          {state === 'FAILED' && (
            <g>
              <path
                d="M17 17l10 10M27 17l-10 10"
                fill="none"
                stroke={strokeColor}
                strokeWidth="2.2"
                strokeLinecap="round"
              />
            </g>
          )}

          {state === 'CANCELLED' && (
            <line
              x1="16"
              y1="22"
              x2="28"
              y2="22"
              stroke={strokeColor}
              strokeWidth="2.2"
              strokeLinecap="round"
            />
          )}
        </svg>
      </div>
    );
  }

  // Detailed Stage Visualizer for DownloadDetailsPanel & Active Hero
  return (
    <div
      className={`p-4 rounded-xl bg-[var(--tf-bg-secondary)] border border-[var(--tf-border)] space-y-3 ${
        !shouldAnimate ? 'tf-anim-paused' : ''
      } ${state === 'CANCELLED' ? 'opacity-65' : ''}`}
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span
            className="w-2.5 h-2.5 rounded-full shrink-0"
            style={{ backgroundColor: strokeColor }}
            aria-hidden="true"
          />
          <span className="text-xs font-semibold text-[var(--tf-text)] uppercase tracking-wider">
            {meta.state}
          </span>
          <span className="text-xs text-[var(--tf-text-secondary)]">
            {meta.description}
          </span>
        </div>

        <div className="flex items-center gap-3 text-[11px] font-mono tabular-nums text-[var(--tf-text-secondary)]">
          <span>Logical Chunks: <strong className="text-[var(--tf-text)]">{logicalChunks}</strong></span>
          <span aria-hidden="true">·</span>
          <span>Active Connections: <strong className="text-[var(--tf-accent)]">{activeConnections}</strong></span>
          {!shouldAnimate && (
            <>
              <span aria-hidden="true">·</span>
              <span>{prefersReducedMotion ? 'Reduced Motion' : 'Paused (Hidden)'}</span>
            </>
          )}
        </div>
      </div>

      {/* Original Branded SVG Transfer Pipeline */}
      <div className="relative rounded-lg bg-[var(--tf-surface)] border border-[var(--tf-border)] px-4 py-3 overflow-hidden">
        <svg
          viewBox="0 0 560 76"
          className="w-full h-16"
          role="img"
          aria-label={`TurboFetch transfer pipeline in ${meta.label} state (${clampedPct}%)`}
        >
          {/* Origin Source Node */}
          <g transform="translate(28, 38)">
            <circle
              r="18"
              fill={softHalo}
              stroke="var(--tf-border)"
              strokeWidth="1.4"
            />
            {state === 'CONNECTING' && shouldAnimate && (
              <circle r="18" fill="none" stroke={strokeColor} strokeWidth="1.4" className="tf-anim-pulse" />
            )}
            <circle r="5" fill={strokeColor} />
            <text
              x="0"
              y="30"
              textAnchor="middle"
              fontSize="9"
              fill="var(--tf-text-secondary)"
              fontFamily="var(--font-mono)"
            >
              ORIGIN
            </text>
          </g>

          {/* Left Conduit: Origin -> Central File */}
          <g>
            {Array.from({ length: streamLanes }).map((_, idx) => {
              const offsetY =
                streamLanes === 1
                  ? 38
                  : 18 + (idx * 40) / Math.max(1, streamLanes - 1);
              const convergeY = state === 'MERGING' ? 38 : offsetY;
              return (
                <g key={idx}>
                  <path
                    d={`M 52 ${offsetY} C 130 ${offsetY}, 185 ${convergeY}, 244 ${convergeY}`}
                    fill="none"
                    stroke="var(--tf-border)"
                    strokeWidth="2"
                    strokeDasharray={state === 'CONNECTING' || state === 'FAILED' ? '4 4' : undefined}
                  />
                  {state === 'MERGING' && (
                    <path
                      d={`M 52 ${offsetY} C 130 ${offsetY}, 185 38, 244 38`}
                      fill="none"
                      stroke={strokeColor}
                      strokeWidth="2.2"
                      className={shouldAnimate ? 'tf-anim-merge' : ''}
                    />
                  )}
                  {isPacketMoving && (
                    <g transform={`translate(110, ${(offsetY + convergeY) / 2})`}>
                      <rect
                        x="-6"
                        y="-2.2"
                        width="12"
                        height="4.4"
                        rx="2.2"
                        fill={strokeColor}
                        className={idx % 2 === 0 ? 'tf-anim-packet' : 'tf-anim-packet-delay'}
                      />
                    </g>
                  )}
                </g>
              );
            })}
          </g>

          {/* Central Branded TurboFetch File Vault Symbol */}
          <g transform="translate(280, 38)">
            <circle
              r="26"
              fill={softHalo}
              stroke="var(--tf-border)"
              strokeWidth="1.5"
            />
            <circle
              r="26"
              fill="none"
              stroke={strokeColor}
              strokeWidth="2.6"
              strokeLinecap="round"
              strokeDasharray={2 * Math.PI * 26}
              strokeDashoffset={2 * Math.PI * 26 * (1 - clampedPct / 100)}
              transform="rotate(-90)"
              style={{ transition: prefersReducedMotion ? 'none' : 'stroke-dashoffset 240ms ease-out' }}
            />
            {/* File Silhouette */}
            <path
              d="M-8 -11h10l5 5v15a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V-9a2 2 0 0 1 2-2z"
              fill="var(--tf-surface)"
              stroke={strokeColor}
              strokeWidth="1.6"
            />
            {state === 'VERIFYING' && (
              <line
                x1="-12"
                y1="0"
                x2="12"
                y2="0"
                stroke={strokeColor}
                strokeWidth="2.2"
                strokeLinecap="round"
                className={shouldAnimate ? 'tf-anim-scan' : ''}
              />
            )}
            {state === 'COMPLETED' && (
              <path
                d="M-5 1l3.5 3.5 7-7"
                fill="none"
                stroke={strokeColor}
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className={shouldAnimate ? 'tf-anim-check' : ''}
              />
            )}
            {state === 'PAUSED' && (
              <g>
                <rect x="-3.5" y="-4" width="2.2" height="9" rx="1" fill={strokeColor} />
                <rect x="1.3" y="-4" width="2.2" height="9" rx="1" fill={strokeColor} />
              </g>
            )}
            {state === 'FAILED' && (
              <path
                d="M-4 -3l8 8m0-8l-8 8"
                fill="none"
                stroke={strokeColor}
                strokeWidth="2"
                strokeLinecap="round"
              />
            )}
          </g>

          {/* Right Conduit: Central File -> Integrity & Device Target */}
          <line
            x1="312"
            y1="38"
            x2="508"
            y2="38"
            stroke={state === 'COMPLETED' || state === 'VERIFYING' || state === 'MERGING' ? strokeColor : 'var(--tf-border)'}
            strokeWidth="2"
            strokeDasharray={state === 'COMPLETED' ? undefined : '4 4'}
          />
          {(state === 'VERIFYING' || state === 'MERGING') && shouldAnimate && (
            <rect
              x="360"
              y="35.5"
              width="14"
              height="5"
              rx="2.5"
              fill={strokeColor}
              className="tf-anim-packet"
            />
          )}

          {/* Device Verified Output Node */}
          <g transform="translate(532, 38)">
            <circle
              r="18"
              fill={state === 'COMPLETED' ? 'var(--tf-success-soft)' : 'var(--tf-bg-secondary)'}
              stroke={state === 'COMPLETED' ? 'var(--tf-success)' : 'var(--tf-border)'}
              strokeWidth="1.5"
            />
            {state === 'COMPLETED' ? (
              <path
                d="M-5 0.5l3.5 3.5 7-7"
                fill="none"
                stroke="var(--tf-success)"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ) : (
              <text
                x="0"
                y="3"
                textAnchor="middle"
                fontSize="9"
                fill="var(--tf-text)"
                fontFamily="var(--font-mono)"
              >
                {clampedPct}%
              </text>
            )}
            <text
              x="0"
              y="30"
              textAnchor="middle"
              fontSize="9"
              fill="var(--tf-text-secondary)"
              fontFamily="var(--font-mono)"
            >
              DEVICE
            </text>
          </g>
        </svg>
      </div>
    </div>
  );
}
