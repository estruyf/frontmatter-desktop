// One screen that breaks must not take the rest of the app, and what was not saved, with it.

import { Component, type ReactNode } from 'react';

export class Boundary extends Component<{ children: ReactNode }, { problem: string }> {
  state = { problem: '' };
  static getDerivedStateFromError = (e: unknown) => ({ problem: (e instanceof Error && e.message) || 'Unknown error' });

  render() {
    return this.state.problem ? (
      <main className="empty" role="alert">
        <h1>This screen stopped working</h1>
        <p>Your changes are still here. You can go to another screen, or try again.</p>
        <p className="hint">{this.state.problem}</p>
        <button className="button primary" onClick={() => this.setState({ problem: '' })}>Try again</button>
      </main>
    ) : this.props.children;
  }
}
