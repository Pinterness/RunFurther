const medical = require('../services/medicalService');
const read = work => async (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  try { res.json(await work(req)); } catch (error) { next(error); }
};
const write = work => async (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  try { const result = await work(req); res.status(result.status).json(result.body); } catch (error) { next(error); }
};
module.exports = {
  openCase: write(medical.openCase), closeCase: write(medical.closeCase), ambulance: write(medical.ambulance),
  listCases: read(req => medical.readCases(req)), viewCase: read(req => medical.readCases(req, true)),
  runnerContact: read(medical.runnerContact), accessLog: read(medical.accessLog), stats: read(medical.stats),
  getRetention: read(medical.getRetention), setRetention: read(medical.setRetention),
};
