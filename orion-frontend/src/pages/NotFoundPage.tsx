import { Link } from 'react-router-dom';

export function NotFoundPage() {
  return (
    <div className="flex flex-col items-center justify-center py-24 text-center">
      <p className="text-sm font-medium text-indigo-600 dark:text-indigo-400">404</p>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">Esta página no existe</h1>
      <Link to="/" className="btn-primary mt-6">
        Volver al dashboard
      </Link>
    </div>
  );
}