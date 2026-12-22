import { Component, type ReactNode } from 'react';

/** Se uma tela quebrar, mostra uma saída em vez de uma página em branco. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="center-message full" role="alert">
        <p>Algo deu errado nesta tela.</p>
        <p className="muted">O que você já escreveu está guardado neste aparelho.</p>
        <button className="button primary" onClick={() => location.reload()}>
          Recarregar
        </button>
      </div>
    );
  }
}
