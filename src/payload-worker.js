import { runExperiment } from './payload-physics.js';
import { illuminationModel } from './payload-environment.js';

self.onmessage = ({ data }) => {
  try {
    const { jobs, geometry, orbit } = data;
    for (let j = 0; j < jobs.length; j++) {
      const job = jobs[j];
      const solve = illuminationModel(geometry[j]);
      let last = -1;
      const result = runExperiment({ ...job, orbit }, (q, sec) => {
        const pc = Math.floor((100 * (j + sec / job.duration)) / jobs.length);
        if (pc >= last + 2) {
          last = pc;
          self.postMessage({ pc });
        }
        return solve(q);
      });
      self.postMessage({ result, j });
    }
  } catch (e) {
    self.postMessage({ error: String(e.message || e) });
  }
};
