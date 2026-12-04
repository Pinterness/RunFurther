const tasksFromText = text => text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
const validTasks = tasks => Array.isArray(tasks) && tasks.length <= 20 && tasks.every(line => typeof line === 'string' && line.trim().length > 0 && line.trim().length <= 200 && !/[<>\r\n]/.test(line));
const TASKS_ERROR = 'Tối đa 20 việc, mỗi dòng từ 1 đến 200 ký tự. Chỉ nhập chữ thuần, không dùng HTML.';
module.exports = { tasksFromText, validTasks, TASKS_ERROR };
