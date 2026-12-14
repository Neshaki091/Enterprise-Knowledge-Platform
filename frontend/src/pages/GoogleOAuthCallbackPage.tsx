import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { CheckCircle2, XCircle } from "lucide-react";
import { integrationsApi } from "@/lib/api";
import { describeApiError } from "@/lib/api-client";
import type { GoogleConnectionStatusResponse } from "@/lib/types";
import { Spinner } from "@/components/feedback/spinner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const GOOGLE_OAUTH_CHANNEL = "ekp-google-oauth";
export const GOOGLE_OAUTH_RETURN_KEY = "ekp.google.oauth.returnTo";

// Khử trùng lặp khi React StrictMode chạy effect 2 lần vì `state` JTI chỉ dùng 1 lần.
const callbackInflight = new Map<string, Promise<GoogleConnectionStatusResponse>>();

function notifyOpenerAndMaybeClose(payload: {
  ok: boolean;
  email?: string | null;
  error?: string;
}): boolean {
  try {
    if (typeof BroadcastChannel !== "undefined") {
      const ch = new BroadcastChannel(GOOGLE_OAUTH_CHANNEL);
      ch.postMessage({ type: "ekp:google-oauth-done", ...payload });
      ch.close();
    }
  } catch {
    // Trình duyệt chặn BroadcastChannel: fallback sang window.opener.
  }

  if (window.opener && !window.opener.closed) {
    try {
      window.opener.postMessage(
        { type: "ekp:google-oauth-done", ...payload },
        window.location.origin,
      );
      window.setTimeout(() => window.close(), 900);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

/** Trang cầu nối OAuth Callback cùng origin SPA: gửi code + state kèm EKP Bearer JWT về Backend. */
export function GoogleOAuthCallbackPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [status, setStatus] = useState<"loading" | "success" | "error">("loading");
  const [message, setMessage] = useState("Đang xác minh phiên OAuth2 PKCE và lưu mã hóa token...");
  const [isPopup, setIsPopup] = useState(false);

  useEffect(() => {
    const oauthErr = searchParams.get("error");
    const code = searchParams.get("code");
    const state = searchParams.get("state");

    if (oauthErr) {
      const errMsg = `Google từ chối cấp quyền (${oauthErr}).`;
      setStatus("error");
      setMessage(errMsg);
      setIsPopup(notifyOpenerAndMaybeClose({ ok: false, error: errMsg }));
      return;
    }

    if (!code || !state) {
      const errMsg = "Thiếu tham số code hoặc state từ Google OAuth Callback.";
      setStatus("error");
      setMessage(errMsg);
      setIsPopup(notifyOpenerAndMaybeClose({ ok: false, error: errMsg }));
      return;
    }

    const dedupKey = `${state}:${code}`;
    let promise = callbackInflight.get(dedupKey);
    if (!promise) {
      promise = integrationsApi.completeGoogleOAuth(code, state);
      callbackInflight.set(dedupKey, promise);
    }

    let cancelled = false;
    promise
      .then((res) => {
        if (cancelled) return;
        setStatus("success");
        setMessage(`Đã kết nối thành công tài khoản ${res.google_email ?? "Google"}.`);
        const openedPopup = notifyOpenerAndMaybeClose({ ok: true, email: res.google_email });
        setIsPopup(openedPopup);
        if (!openedPopup) {
          let returnTo = "/integrations";
          try {
            const saved = window.sessionStorage.getItem(GOOGLE_OAUTH_RETURN_KEY);
            if (saved && saved.startsWith("/")) returnTo = saved;
            window.sessionStorage.removeItem(GOOGLE_OAUTH_RETURN_KEY);
          } catch {
            // Bỏ qua lỗi sessionStorage.
          }
          window.setTimeout(() => navigate(returnTo, { replace: true }), 900);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        const errMsg = describeApiError(err, "Không thể hoàn tất xác thực Google OAuth.");
        setStatus("error");
        setMessage(errMsg);
        setIsPopup(notifyOpenerAndMaybeClose({ ok: false, error: errMsg }));
      });

    return () => {
      cancelled = true;
    };
  }, [navigate, searchParams]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/30 p-4">
      <Card className="w-full max-w-md shadow-lg">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            {status === "loading" ? <Spinner className="h-5 w-5 text-indigo-600" /> : null}
            {status === "success" ? <CheckCircle2 className="h-5 w-5 text-emerald-600" /> : null}
            {status === "error" ? <XCircle className="h-5 w-5 text-red-600" /> : null}
            Kết nối Google Workspace
          </CardTitle>
          <CardDescription>
            Xác thực OAuth2 PKCE S256 ràng buộc phiên EKP đa khách thuê
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-foreground">{message}</p>
          {status !== "loading" ? (
            <div className="flex justify-end gap-2">
              {isPopup ? (
                <Button size="sm" variant="outline" onClick={() => window.close()}>
                  Đóng cửa sổ
                </Button>
              ) : (
                <Button size="sm" onClick={() => navigate("/integrations", { replace: true })}>
                  Quay lại Tích hợp
                </Button>
              )}
            </div>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
