// Finds the closest feature to the search result within a given tolerance, matching specific selection criteria.
export function findSearchResultFeature(features, result, tolerance) {
	const selection = result.selection;
	const coordinate = [result.lon, result.lat];
	let closestFeature;
	let closestDistance = tolerance * tolerance;

	features.forEach(function (feature) {
		const link = feature.linkData;
		if (!link ||
			(selection.linkId && link.linkId !== selection.linkId) ||
			(selection.linearLocationId > 0 && link.linearLocationId !== selection.linearLocationId) ||
			(selection.mmlId && String(link.mmlId) !== selection.mmlId) ||
			(selection.roadNumber !== undefined && link.roadNumber !== selection.roadNumber) ||
			(selection.roadPartNumber !== undefined && link.roadPartNumber !== selection.roadPartNumber) ||
			(selection.trackCode !== undefined && link.trackCode !== selection.trackCode) ||
			(selection.addrM !== undefined && (!link.addrMRange ||
				selection.addrM < link.addrMRange.start || selection.addrM > link.addrMRange.end))) {
			return;
		}

		const closestPoint = feature.getGeometry().getClosestPoint(coordinate);
		const distance = ((closestPoint[0] - coordinate[0]) ** 2) + ((closestPoint[1] - coordinate[1]) ** 2);
		if (distance <= closestDistance) {
			closestFeature = feature;
			closestDistance = distance;
		}
	});
	return closestFeature;
}
