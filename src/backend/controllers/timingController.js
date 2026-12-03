const timing = require('../services/timingService');
const finish = require('../services/timingFinishService');

async function saveStart(req, res, next) {
  try { const { status, body } = await timing.saveStart(req); res.set('Cache-Control', 'no-store').status(status).json(body); } catch (error) { next(error); }
}
async function listStarts(req, res, next) {
  try { res.set('Cache-Control', 'no-store').json(await timing.listStarts(req)); } catch (error) { next(error); }
}
async function saveFinish(req, res, next) {
  try { const { status, body } = await finish.saveFinish(req); res.set('Cache-Control', 'no-store').status(status).json(body); } catch (error) { next(error); }
}
function editFinish(undo) {
  return async (req, res, next) => {
    try { const { status, body } = await finish.editFinish(req, undo); res.set('Cache-Control', 'no-store').status(status).json(body); } catch (error) { next(error); }
  };
}
async function unassignBib(req, res, next) {
  try { const { status, body } = await finish.unassignBib(req); res.set('Cache-Control', 'no-store').status(status).json(body); } catch (error) { next(error); }
}
async function listFinishes(req, res, next) {
  try { res.set('Cache-Control', 'no-store').json(await finish.listFinishes(req)); } catch (error) { next(error); }
}
module.exports = { saveStart, listStarts, saveFinish, listFinishes, assignBib: editFinish(false), unassignBib, undoFinish: editFinish(true) };
