// Renders the road number with an optional tooltip showing the road name
export function renderRoadNumber(roadNumber, roadName) {
	if (roadNumber === undefined || roadNumber === null || roadNumber === '') return '';
	const number = _.escape(roadNumber);
	return roadName ? `<span title="${roadName}">${number}</span>` : number;
}
