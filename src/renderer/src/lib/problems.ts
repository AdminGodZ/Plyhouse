import { NoGame } from '../../../shared/game-file'
import { messageOf } from './requests'

/** Something that went wrong: what it means for the user, why, and a way out. */
export interface Problem {
  /** What doesn't work now, without a full stop. */
  title: string
  /** Why, or what to do about it, in whole sentences. */
  text?: string
  action?: { name: string; run: () => void }
  /** Once this is right again, the message goes. */
  until?: 'saved' | 'analyzing' | 'playing'
  /** Nothing is lost when it goes on its own after a while. */
  passing?: true
}

export const problemOf = (
  title: string,
  error: unknown,
  more?: Omit<Problem, 'title' | 'text'>
): Problem => ({ title, text: messageOf(error), ...more })

/** Why a pasted or typed text doesn't open. */
export const importProblem = (error: unknown): Problem =>
  problemOf(error instanceof NoGame ? 'No game found' : 'This game can’t be opened', error, {
    passing: true
  })

/** What a dialog says about its own work. A study that isn't saved is none of its business. */
export const inDialog = (problem: Problem): boolean => problem.until !== 'saved'
