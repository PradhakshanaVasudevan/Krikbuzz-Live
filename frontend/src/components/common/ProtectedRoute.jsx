import { ShieldAlert, Loader2 } from 'lucide-react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.jsx';

export default function ProtectedRoute({ children, allowedRoles }) {
  const { isAuthenticated, isLoading, user } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#070d16] text-slate-200 p-6">
        <Loader2 className="h-8 w-8 animate-spin text-emerald-400" />
        <p className="mt-3 text-sm text-slate-400">Verifying your match pass...</p>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  if (allowedRoles && allowedRoles.length > 0 && !allowedRoles.includes(user?.role)) {
    return (
      <main className="min-h-screen flex items-center justify-center bg-[#070d16] px-4 py-12">
        <div className="w-full max-w-md rounded-2xl border border-amber-500/30 bg-slate-900/90 p-8 text-center shadow-2xl">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-amber-500/15 text-amber-400">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <h1 className="mt-4 text-xl font-semibold text-white">Access Restricted</h1>
          <p className="mt-2 text-sm text-slate-400">
            Your account role (<span className="font-medium text-amber-300">{user?.role}</span>)
            does not have permission to view this page.
          </p>
          <Link
            to="/"
            className="mt-6 inline-flex items-center justify-center rounded-lg bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400"
          >
            Back to Match Centre
          </Link>
        </div>
      </main>
    );
  }

  return children;
}
