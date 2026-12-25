/**
 * Saves before the window closes. A failed save used to block the close for good:
 * every later attempt retried the same failing save, so neither closing the window
 * nor quitting worked. Now the user decides whether to close without saving.
 */
export async function prepareToClose(
  save: () => Promise<void>,
  confirmDiscard: (error: unknown) => boolean
): Promise<void> {
  try {
    await save()
  } catch (error) {
    if (!confirmDiscard(error)) throw error
  }
}
