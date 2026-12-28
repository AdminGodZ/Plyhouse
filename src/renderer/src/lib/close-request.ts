/**
 * Saves before the window closes or another study opens. A failed save used to block both for good:
 * every later attempt retried the same failing save, so neither closing the window nor quitting
 * worked. Now the user decides whether to go on without saving. The result says whether they did.
 */
export async function saveOrDiscard(
  save: () => Promise<void>,
  confirmDiscard: (error: unknown) => boolean
): Promise<boolean> {
  try {
    await save()
    return false
  } catch (error) {
    if (!confirmDiscard(error)) throw error
    return true
  }
}
