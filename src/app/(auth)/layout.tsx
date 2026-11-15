export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-muted/40 p-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center">
          <div className="text-2xl font-semibold tracking-tight text-emerald-700">FinexERP</div>
          <p className="text-sm text-muted-foreground">Cloud accounting for Bangladesh and beyond</p>
        </div>
        {children}
      </div>
    </main>
  );
}
