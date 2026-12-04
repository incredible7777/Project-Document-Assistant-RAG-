import { runEvaluation } from '../backend/src/runEval.js';

runEvaluation().catch((err) => {
  console.error(err);
  process.exit(1);
});
