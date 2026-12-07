import { useEffect, useState } from "react";
import { ApiError } from "../api/client";
import {
  confirmRunNow,
  previewRunNow,
  type RunNowPreviewResponse,
  type SplitExecutionRead,
} from "../api/splitExecutions";
import { useAuth } from "../context/AuthContext";

interface RunNowModalProps {
  open: boolean;
  onClose: () => void;
  onCompleted?: (execution: SplitExecutionRead) => void;
}

export function RunNowModal({
  open,
  onClose,
  onCompleted,
}: RunNowModalProps) {
  const { token } = useAuth();
  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState<RunNowPreviewResponse | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState("");

  useEffect(() => {
    if (!open || !token) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setConfirmed(false);
    setIdempotencyKey(
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? `ui-${crypto.randomUUID()}`
        : `ui-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
    );

    previewRunNow(token, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) {
          setPreview(res);
        }
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(
          err instanceof ApiError
            ? err.message
            : "Unable to preview manual split run."
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [open, token]);

  if (!open) return null;

  async function handleConfirm() {
    if (!token || !preview?.eligible || !idempotencyKey) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await confirmRunNow(token, idempotencyKey);
      onCompleted?.(res.execution);
      onClose();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Split execution failed."
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="run-now-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#0B1523]/40 p-4 backdrop-blur-[2px]"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) {
          onClose();
        }
      }}
    >
      <div className="w-full max-w-[560px] rounded-[22px] border border-[#EAECF0] bg-[#FFFFFF] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-[#EAECF0] pb-4">
          <div>
            <p className="m-0 text-[12px] font-medium uppercase tracking-wide text-[#249AF3]">
              Manual Split Run
            </p>
            <h2
              id="run-now-modal-title"
              className="mt-0.5 mb-0 text-[20px] font-semibold text-[#101828]"
            >
              Run Now — Review Allocations
            </h2>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Close Run Now dialog"
            className="h-8 w-8 cursor-pointer rounded-lg border-0 bg-transparent text-[#667085] hover:bg-[#F2F4F7] hover:text-[#101828]"
          >
            ×
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-[13px] text-[#991B1B]"
          >
            {error}
          </div>
        )}

        {loading ? (
          <div className="mt-5 h-[180px] animate-pulse rounded-[14px] bg-[#F8FAFC]" />
        ) : !preview ? null : (
          <div className="mt-5 space-y-4">
            <div className="grid grid-cols-2 gap-3 rounded-[14px] border border-[#EAECF0] bg-[#F8FAFC] p-4 sm:grid-cols-3">
              <div>
                <p className="m-0 text-[11.5px] text-[#667085]">Available Salary</p>
                <p className="mt-0.5 mb-0 text-[16px] font-semibold text-[#101828] tabular-nums">
                  {preview.formatted_available_funds}
                </p>
              </div>
              <div>
                <p className="m-0 text-[11.5px] text-[#667085]">Planned Split</p>
                <p className="mt-0.5 mb-0 text-[16px] font-semibold text-[#249AF3] tabular-nums">
                  {preview.formatted_planned_total}
                </p>
              </div>
              <div>
                <p className="m-0 text-[11.5px] text-[#667085]">Remaining Salary</p>
                <p className="mt-0.5 mb-0 text-[16px] font-semibold text-[#101828] tabular-nums">
                  {preview.formatted_remaining_after}
                </p>
              </div>
            </div>

            {!preview.eligible ? (
              <div className="rounded-[14px] border border-[#FEDF89] bg-[#FFFAEB] p-4 text-[13.5px] text-[#B54708]">
                {preview.reason ||
                  "Manual split run is currently unavailable for your salary account."}
              </div>
            ) : (
              <>
                <div className="max-h-[240px] space-y-2 overflow-y-auto pr-1">
                  {preview.items.map((item) => (
                    <div
                      key={item.split_rule_id}
                      className="flex items-center justify-between gap-3 rounded-[12px] border border-[#EAECF0] bg-[#FFFFFF] px-3.5 py-2.5 text-[13px]"
                    >
                      <div className="min-w-0">
                        <p className="m-0 truncate font-semibold text-[#101828]">
                          P{item.priority} • {item.rule_name}
                        </p>
                        <p className="m-0 truncate text-[12px] text-[#667085]">
                          {item.destination_name}
                          {item.destination_detail ? ` (${item.destination_detail})` : ""}
                        </p>
                        {item.skip_reason && (
                          <p className="mt-0.5 mb-0 text-[11.5px] text-[#B54708]">
                            {item.skip_reason}
                          </p>
                        )}
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="m-0 font-semibold text-[#101828] tabular-nums">
                          {item.formatted_expected_actual_amount}
                        </p>
                        <span
                          className={[
                            "inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium capitalize",
                            item.action === "execute"
                              ? "bg-[#ECFDF3] text-[#067647]"
                              : "bg-[#FFFAEB] text-[#B54708]",
                          ].join(" ")}
                        >
                          {item.action === "execute" ? "Will execute" : "Skipped"}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>

                <label className="flex cursor-pointer items-center gap-2.5 text-[13px] font-medium text-[#344054]">
                  <input
                    type="checkbox"
                    checked={confirmed}
                    onChange={(e) => setConfirmed(e.target.checked)}
                    className="h-4 w-4 accent-[#249AF3]"
                  />
                  <span>
                    Confirm manual split execution for {preview.formatted_planned_total}.
                  </span>
                </label>
              </>
            )}
          </div>
        )}

        <div className="mt-6 flex justify-end gap-2.5 border-t border-[#EAECF0] pt-4">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="h-[40px] cursor-pointer rounded-[10px] border border-[#D0D5DD] bg-[#FFFFFF] px-4 text-[13.5px] font-medium text-[#344054] hover:bg-[#F9FAFB]"
          >
            Close
          </button>
          {preview?.eligible && (
            <button
              type="button"
              disabled={!confirmed || submitting}
              onClick={() => void handleConfirm()}
              className="h-[40px] cursor-pointer rounded-[10px] border-0 bg-[#249AF3] px-5 text-[13.5px] font-medium text-[#FFFFFF] hover:bg-[#1A8CE3] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting ? "Executing..." : "Confirm Run Now"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
