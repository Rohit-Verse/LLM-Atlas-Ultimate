/** Shown the moment a task is chosen: the empty room it opens into, not a spinner. */
export default function Loading() {
  return (
    <div role="status" aria-busy="true" className="flex min-h-0 flex-1 flex-col">
      <span className="sr-only">Opening the project</span>
    </div>
  );
}
