import { Suspense, lazy } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { AppShell } from "@/components/layout/AppShell";
import { Spinner } from "@/components/feedback/spinner";
import { PublicOnly, RequireAdmin, RequireAuth, RequireSuperuser } from "@/features/auth/guards";
import { LoginPage } from "@/pages/LoginPage";
import { RegisterPage } from "@/pages/RegisterPage";

/**
 * Trang nghiệp vụ được tách chunk theo route để giảm bundle khởi động.
 * Trang đăng nhập/đăng ký giữ eager vì là cửa vào đầu tiên của SPA.
 */
const WorkspacePage = lazy(() =>
  import("@/pages/WorkspacePage").then((module) => ({ default: module.WorkspacePage })),
);
const ChatPage = lazy(() =>
  import("@/pages/ChatPage").then((module) => ({ default: module.ChatPage })),
);
const SearchPage = lazy(() =>
  import("@/pages/SearchPage").then((module) => ({ default: module.SearchPage })),
);
const DocumentsPage = lazy(() =>
  import("@/pages/DocumentsPage").then((module) => ({ default: module.DocumentsPage })),
);
const TeamPage = lazy(() =>
  import("@/pages/TeamPage").then((module) => ({ default: module.TeamPage })),
);
const McpConnectorsPage = lazy(() =>
  import("@/pages/McpConnectorsPage").then((module) => ({ default: module.McpConnectorsPage })),
);
const TenantAdminPage = lazy(() =>
  import("@/pages/TenantAdminPage").then((module) => ({ default: module.TenantAdminPage })),
);
const PlatformAdminPage = lazy(() =>
  import("@/pages/PlatformAdminPage").then((module) => ({ default: module.PlatformAdminPage })),
);
const TenantsPage = lazy(() =>
  import("@/pages/TenantsPage").then((module) => ({ default: module.TenantsPage })),
);
const ForbiddenPage = lazy(() =>
  import("@/pages/ForbiddenPage").then((module) => ({ default: module.ForbiddenPage })),
);
const NotFoundPage = lazy(() =>
  import("@/pages/NotFoundPage").then((module) => ({ default: module.NotFoundPage })),
);

function RouteFallback() {
  return (
    <div className="flex h-full min-h-[50vh] w-full items-center justify-center" role="status" aria-live="polite">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Spinner /> Đang tải không gian làm việc…
      </div>
    </div>
  );
}

/** Bảng định tuyến SPA với 3 lớp bảo vệ: phiên đăng nhập → vai trò Tenant → Super-Admin. */
export default function App() {
  return (
    <Suspense fallback={<RouteFallback />}>
      <Routes>
        <Route element={<PublicOnly />}>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
        </Route>

        <Route element={<RequireAuth />}>
          <Route element={<AppShell />}>
            <Route index element={<Navigate to="/workspace" replace />} />
            <Route path="/workspace" element={<WorkspacePage />} />
            <Route path="/chat" element={<ChatPage />} />
            <Route path="/search" element={<SearchPage />} />
            <Route path="/documents" element={<DocumentsPage />} />
            <Route path="/forbidden" element={<ForbiddenPage />} />

            <Route element={<RequireAdmin />}>
              <Route path="/team" element={<TeamPage />} />
              <Route path="/mcp-connectors" element={<McpConnectorsPage />} />
              <Route path="/admin/tenant" element={<TenantAdminPage />} />
            </Route>

            <Route element={<RequireSuperuser />}>
              <Route path="/admin/platform" element={<PlatformAdminPage />} />
              <Route path="/admin/tenants" element={<TenantsPage />} />
            </Route>

            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Route>
      </Routes>
    </Suspense>
  );
}
