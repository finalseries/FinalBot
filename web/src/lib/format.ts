const whole = new Intl.NumberFormat('zh-Hans');
const short = new Intl.NumberFormat('zh-Hans', { notation: 'compact', maximumFractionDigits: 1 });
const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

export const formatCount = (value: number) => whole.format(value);
// For chart axes, where 12,000 takes too much room.
export const formatShort = (value: number) => (value < 10000 ? whole : short).format(value);

export function formatDuration(seconds: number) {
	const minutes = Math.round(seconds / 60);
	if (minutes < 60) return `${minutes} 分钟`;
	const hours = Math.floor(minutes / 60);
	// Minutes no longer matter once there are this many hours.
	if (hours >= 100 || minutes % 60 === 0) return `${whole.format(Math.round(minutes / 60))} 小时`;
	return `${hours} 小时 ${minutes % 60} 分`;
}

// Dates arrive as calendar days of the bot's own time zone: read them as they are, in no other one.
export function formatDay(date: string, withWeekday = false) {
	const day = new Date(`${date}T00:00:00Z`);
	const text = `${day.getUTCMonth() + 1}/${day.getUTCDate()}`;
	return withWeekday ? `${text} ${weekdays[day.getUTCDay()]}` : text;
}
