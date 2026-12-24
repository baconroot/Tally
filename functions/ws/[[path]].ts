interface PagesEnv {
  API_WORKER: Fetcher;
}

export const onRequest: PagesFunction<PagesEnv> = (context) => {
  return context.env.API_WORKER.fetch(context.request);
};
