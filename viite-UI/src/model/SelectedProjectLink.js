
import { updateProjectMenu } from '@view/project-menu/ProjectMenu.js';
import { highlightProjectLinkLayerFeatures } from '@view/map/layers/ProjectLinkLayer.js';
import { getProjectLink, getMultiProjectLinks } from '@model/ProjectCollection.js';

/**
 * SelectedProjectLink
 *
 * Module-level selection manager.
 *
 * Example:
 *   import { open, clearSelection, isSelected } from './SelectedProjectLink.js';
 *
 *   open(linkId, false);
 *   clearSelection();
 */

// Shared selection state
let current = [];
let ids = [];
let dirty = false;

// --------------------------------------------------
// Selection
// --------------------------------------------------

export function open(id, multiSelect = false) {
	if (multiSelect) {
		ids = getMultiProjectLinks(id);
		current = getProjectLink(ids);
	} else {
		ids = [id];
		current = getProjectLink(ids);
	}

	updateProjectMenu(getSelectedProjectLinks());
	highlightProjectLinkLayerFeatures();
}

export function openCtrl(linkIds) {
	if (linkIds.length === 0) {
		clearSelection();
		return;
	}

	const added = _.difference(linkIds, ids);

	ids = linkIds;

	current = _.filter(current, link =>
		_.includes(linkIds, link.getData().id || link.getData().linkId)
	);

	current = current.concat(getProjectLink(added));

	updateProjectMenu(getSelectedProjectLinks());
	highlightProjectLinkLayerFeatures();
}

export function clearSelection() {
	current = [];
	ids = [];
}

export function isSelected(linkId) {
	return _.includes(ids, linkId);
}

// --------------------------------------------------
// Getting selected links
// --------------------------------------------------

export function getSelectedProjectLinks() {
	return current.map(link => link.getData());
}

export function setSelectedProjectLinks(newSelection) {
	current = newSelection;
	ids = current.map(link => {
		const data = link.getData();
		return data.id > 0 ? data.id : data.linkId;
	});
}

// --------------------------------------------------
// Selection state
// --------------------------------------------------

export function isDirty() {
	return dirty;
}

export function setDirty(value) {
	dirty = value;
}

export function isSplit() {
	const selected = getSelectedProjectLinks();
	return selected.length > 1 &&
		!_.isUndefined(selected[0].connectedLinkId);
}

export function isMultiLink() {
	const selected = getSelectedProjectLinks();
	return selected.length > 1 &&
		_.isUndefined(selected[0].connectedLinkId);
}
