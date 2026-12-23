// An error whose message is meant for chat users (e.g. "not supported yet"), shown instead of
// the generic "解析失败" reply. Messages of ordinary errors stay in the logs only.
class UserFacingError extends Error {
	declare userMessage: string;
	declare code?: string;

	constructor(userMessage: string) {
		super(userMessage);
		this.name = 'UserFacingError';
		this.userMessage = userMessage;
	}
}

const api = {
	UserFacingError,
};
module.exports = api;
export type Api = typeof api;
