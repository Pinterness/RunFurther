const mongoose = require('mongoose');
const TimingCommand = require('./TimingCommand');

// Biên nhận điều hành tách kho lệnh tính giờ, nhưng giữ cùng ràng buộc UUID, tài khoản, đích và payload.
module.exports = mongoose.models.RaceOpsCommand || mongoose.model('RaceOpsCommand', TimingCommand.schema.clone());
