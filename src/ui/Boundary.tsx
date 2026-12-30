// One screen that breaks must not take the rest of the app, and what was not saved, with it.

import { Component, type ReactNode } from 'react';
import { openFeedback } from './Feedback';

export class Boundary extends Component<{ children: ReactNode }, { problem: string }> {
  state = { problem: '' };
  static getDerivedStateFromError = (e: unknown) => ({ problem: (e instanceof Error && e.message) || 'Unknown error' });

  render() {
    return this.state.problem ? (
      <main className="empty" role="alert">
        <h1>This screen stopped working</h1>
        <p>Your changes are still here. You can go to another screen, or try again.</p>
        <p className="hint">{this.state.problem}</p>
        <div className="row center">
          <button className="button primary" onClick={() => this.setState({ problem: '' })}>Try again</button>
          <button className="button" onClick={() => openFeedback(this.state.problem)}>Report this</button>
        </div>
      </main>
    ) : this.props.children;
  }
}
