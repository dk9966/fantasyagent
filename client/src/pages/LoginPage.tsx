export function LoginPage() {
  const params = new URLSearchParams(window.location.search);
  const error = params.get("error");
  return (
    <div className="login">
      <div className="login__card">
        <p className="login__eyebrow">Yahoo Fantasy Basketball</p>
        <h1 className="login__title">Let the agent set your lineup overnight.</h1>
        <p className="login__copy">
          Sign in with Yahoo. Lineups run by themselves. Add/drop and trades wait in your inbox,
          except a high-bar waiver breakout with an unlocked drop.
        </p>
        {error ? <p className="login__error">{error}</p> : null}
        <a className="button button--primary" href="/auth/yahoo">
          Continue with Yahoo
        </a>
      </div>
    </div>
  );
}
