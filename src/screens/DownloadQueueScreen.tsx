import React from 'react';
import { ArrowDown, ArrowUp, Play, Plus, Trash2, X } from 'lucide-react';
import {
  formatBytes,
  formatTimestamp,
  type DownloadJob,
  type ScreenId,
} from '../types/turbofetch';
import { StatusText } from '../components/common/StatusText';
import { executeBrowserSingleStreamTransfer } from '../services/localEngineClient';

interface DownloadQueueScreenProps {
  jobs: DownloadJob[];
  onJobAction: (id: string, action: 'pause' | 'resume' | 'cancel' | 'move_up' | 'move_down') => void;
  onDeleteJob: (id: string) => void;
  onNavigate: (screen: ScreenId) => void;
}

export function DownloadQueueScreen({
  jobs,
  onJobAction,
  onDeleteJob,
  onNavigate,
}: DownloadQueueScreenProps) {
  const queued = jobs.filter((j) => j.status === 'queued' || j.status === 'paused');

  const handleTriggerBrowser = (job: DownloadJob) => {
    void executeBrowserSingleStreamTransfer(job.id, job.url, job.filename, job.expected_sha256);
    onNavigate('active-downloads');
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <p className="text-sm text-slate-400">
          Ordered transfer queue synchronized across your paired Windows Desktop and Android Mobile engines.
        </p>
        <button
          type="button"
          onClick={() => onNavigate('new-download')}
          className="inline-flex items-center gap-2 px-4 py-2 bg-[#152544] hover:bg-[#1B3057] border border-[#253B66] text-cyan-300 text-xs font-medium rounded-lg whitespace-nowrap w-fit"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Queue Download</span>
        </button>
      </div>

      {queued.length === 0 ? (
        <div className="bg-[#101A30] border border-[#1E2E4E] rounded-xl px-6 py-14 text-center">
          <p className="text-sm font-medium text-slate-200">Download queue is empty</p>
          <p className="text-xs text-slate-400 mt-1">
            Queued or scheduled URLs appear here in execution priority order.
          </p>
        </div>
      ) : (
        <div className="bg-[#101A30] border border-[#1E2E4E] rounded-xl overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1E2E4E] text-xs text-slate-400">
                <th className="py-3 px-4 font-medium">#</th>
                <th className="py-3 px-4 font-medium">File</th>
                <th className="py-3 px-4 font-medium">Profile</th>
                <th className="py-3 px-4 font-medium">Status</th>
                <th className="py-3 px-4 font-medium">Schedule</th>
                <th className="py-3 px-4 font-medium text-right">Size</th>
                <th className="py-3 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E2E4E] text-sm">
              {queued.map((job, idx) => (
                <tr key={job.id} className="hover:bg-[#14203A]">
                  <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-400">
                    {idx + 1}
                  </td>
                  <td className="py-3 px-4 max-w-xs">
                    <div className="font-medium text-slate-100 truncate">{job.filename}</div>
                    <div className="text-xs text-slate-400 font-mono truncate">{job.destination_dir}</div>
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-300 whitespace-nowrap">
                    {job.profile === 'max_speed' ? 'Maximum Speed' : 'Balanced'}
                  </td>
                  <td className="py-3 px-4">
                    <StatusText status={job.status} />
                  </td>
                  <td className="py-3 px-4 font-mono tabular-nums text-xs text-slate-400 whitespace-nowrap">
                    {job.scheduled_for ? formatTimestamp(job.scheduled_for) : 'Immediate'}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-300 whitespace-nowrap">
                    {formatBytes(job.total_bytes)}
                  </td>
                  <td className="py-3 px-4">
                    <div className="flex items-center justify-end gap-1">
                      <button
                        type="button"
                        onClick={() => handleTriggerBrowser(job)}
                        className="p-1.5 text-cyan-300 hover:bg-[#070D1A] rounded-md"
                        title="Run browser single-stream fetch"
                        aria-label={`Start browser transfer for ${job.filename}`}
                      >
                        <Play className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onJobAction(job.id, 'move_up')}
                        className="p-1.5 text-slate-400 hover:text-slate-100 hover:bg-[#070D1A] rounded-md"
                        title="Move up"
                        aria-label="Move up"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onJobAction(job.id, 'move_down')}
                        className="p-1.5 text-slate-400 hover:text-slate-100 hover:bg-[#070D1A] rounded-md"
                        title="Move down"
                        aria-label="Move down"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onJobAction(job.id, 'cancel')}
                        className="p-1.5 text-slate-400 hover:text-amber-300 hover:bg-[#070D1A] rounded-md"
                        title="Cancel"
                        aria-label="Cancel"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteJob(job.id)}
                        className="p-1.5 text-slate-400 hover:text-red-400 hover:bg-[#070D1A] rounded-md"
                        title="Remove"
                        aria-label="Remove"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
