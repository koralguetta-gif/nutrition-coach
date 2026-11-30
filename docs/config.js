// Address of the backend. On the local dev server the app talks to /api instead.
window.COACH_API = ['localhost', '127.0.0.1'].includes(location.hostname)
  ? ''
  : 'https://gpkfrydgswpysgsodyed.supabase.co/functions/v1/coach';
