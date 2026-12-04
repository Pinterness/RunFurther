const service = require('../services/checkpointService');
const read = name => async (req, res, next) => {
  try { res.set('Cache-Control', 'no-store').json(await service[name](req)); } catch (error) { next(error); }
};
const command = name => async (req, res, next) => {
  try { const result = await service[name](req); res.set('Cache-Control', 'no-store').status(result.status).json(result.body); } catch (error) { next(error); }
};
module.exports = { savePass: command('savePass'), overview: read('overview'), setCutoffs: read('setCutoffs'), review: read('review'), confirmDq: command('confirmDq') };
