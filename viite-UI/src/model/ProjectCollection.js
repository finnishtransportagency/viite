/**
 * ProjectCollection - Module-level singleton which manages road address projects and project links
 *
 *
 * Handles project-related operations including:
 * - Project link management and retrieval
 * - Road part reservation and formation
 * - Project validation and publishing
 * - Backend integration for project operations
 * - Dirty state (unsaved) tracking and change management
 *
 * Usage:
 *   // once, at app startup
 *   initProjectCollection(backend);
 *
 *   // anywhere else
 *   import { getCurrentProject, saveProjectLinks } from '@view/project/ProjectCollection.js';
 *   // or, to keep the old `projectCollection.xyz()` call style:
 *   import * as projectCollection from '@model/ProjectCollection.js';
 */
import { ViiteEnumerations } from '@utils/ViiteEnumerations.js';
import { ConfirmPopup } from '@components/modals/ConfirmPopup.js';
import { Spinner } from '@components/spinner/Spinner.js';
import { GeometryUtils } from '@utils/GeometryUtils.js';
import { getUserGeoLocation } from '@view/map/MapView.js';
import { lockProjectLinks, unlockProjectLinks } from '@view/map/layers/ProjectLinkLayer.js';
import {
	checkIfRoadpartReserved,
	createProjectLinks,
	createRoadAddressProject,
	deleteRoadAddressProject,
	directionChangeNewRoadlink,
	getProjectLinks,
	getRoadAddressProjects,
	getRoadAddressProjectStates,
	reOpenProject,
	revertChangesRoadlink as revertChangesRoadlinkRequest,
	saveRoadAddressProject,
	sendProjectChangesToViite,
	updateProjectLinks
} from '@utils/BackendUtils.js';

const noop = function () {};

let backend;
let projectErrors = [];
let reservedParts = [];
let formedParts = [];
let projectInfo;
let currentProject;
let fetchedProjectLinks = [];
let dirtyProjectLinkIds = [];
let dirtyProjectLinks = [];
let publishableProject = false;
const RoadAddressChangeType = ViiteEnumerations.RoadAddressChangeType;
const Track = ViiteEnumerations.Track;
const ALLOWED_ADDR_M_VALUE_PERCENTAGE = 0.2;
let editedEndDistance = false;
let editedBeginDistance = false;

// Must be called once at startup
export function initProjectCollection(backendInstance) {
	backend = backendInstance;
}

const resetEditedDistance = function () {
	editedEndDistance = false;
	editedBeginDistance = false;
};

const projectLinkOperationSuccess = function (operation, response) {
	return {
		ok: true,
		operation: operation,
		response: response
	};
};

const projectLinkOperationFailure = function (message, details = null) {
	return {
		ok: false,
		message: message,
		details: details
	};
};

const ProjectLinkModel = function (data) {
	const getData = function () {
		return data;
	};

	return {
		getData: getData
	};
};

const projectLinks = function () {
	return _.flatten(fetchedProjectLinks);
};

export function getAllProjectLinks() {
	return _.map(projectLinks(), function (projectLink) {
		return projectLink.getData();
	});
}

export function getMultiProjectLinks(id) {
	const chain = _.find(fetchedProjectLinks, function (linkChain) {
		const pureChain = _.map(linkChain, function (l) {
			return l.getData();
		});
		return _.some(pureChain, { id: id }) || _.some(pureChain, { linkId: id });
	});

	return _.map(chain, function (link) {
		if (link.getData().id > 0) {
			return link.getData().id;
		}
		return link.getData().linkId;
	});
}

export function getProjectLink(ids) {
	return _.filter(projectLinks(), function (projectLink) {
		if (projectLink.getData().id > 0) {
			return _.includes(ids, projectLink.getData().id);
		}
		return _.includes(ids, projectLink.getData().linkId);
	});
}

export async function fetchProjectLinks(boundingBox, zoom, projectId, isPublishable) {
	let id = projectId;
	if (typeof id === 'undefined' && typeof projectInfo !== 'undefined') {
		id = projectInfo.id;
	}
	if (id) {
		backend.abortGettingRoadLinks();
	}

	try {
		const fetchedLinks = await getProjectLinks({ boundingBox: boundingBox, zoom: zoom, projectId: id });
		fetchedProjectLinks = _.map(fetchedLinks, function (projectLinkGroup) {
			return _.map(projectLinkGroup, function (projectLink) {
				return new ProjectLinkModel(projectLink);
			});
		});
		if (!_.isUndefined(isPublishable)) {
			publishableProject = isPublishable;
		}
		Spinner.hide();
	} catch (error) {
		if (error.statusText !== 'abort') {
			Spinner.hide();
		}
		throw error;
	}
}

export function getProjects(onlyActive, onProjectsFetched = noop) {
	return getRoadAddressProjects(onlyActive, function (projects) {
		onProjectsFetched(projects);
	});
}

export function getProjectStates(projectIDs, onProjectStatesFetched = noop) {
	if (projectIDs.length > 0) {
		return getRoadAddressProjectStates(projectIDs, function (projects) {
			onProjectStatesFetched(projects);
		});
	}
	return null;
}

export function getProjectsWithLinksById(projectId, onProjectFetched = noop, onSetRecalculatedAfterChangesFlag = noop) {
	return backend.getProjectsWithLinksById(projectId, function (result) {
		currentProject = result;
		projectInfo = {
			id: result.project.id,
			publishable: result.publishable
		};
		setAndWriteProjectErrorsToUser(result.projectErrors);
		setReservedParts(result.reservedInfo);
		setFormedParts(result.formedInfo);
		publishableProject = result.publishable;
		onProjectFetched(projectInfo);
		onSetRecalculatedAfterChangesFlag(false);
	});
}

export function revertRoadAddressChangeType() {
	resetEditedDistance();
	const fetchedLinks = getAllProjectLinks();
	dirtyProjectLinkIds.forEach(function (dirtyLink) {
		_.filter(fetchedLinks, { linkId: dirtyLink.id }).forEach(function (fetchedLink) {
			fetchedLink.status = dirtyLink.status;
		});
	});
}

export function clearRoadAddressProjects() {
	fetchedProjectLinks = [];
	reservedParts = [];
	formedParts = [];
	dirtyProjectLinkIds = [];
	dirtyProjectLinks = [];
	currentProject = undefined;
	projectInfo = undefined;
	backend.abortLoadingProject();
}

// Saves the project with the provided data and resolution, invoking the appropriate callbacks based on the outcome
export function saveProject(data, resolution, callbacks = {}) {
	const onProjectSaved = callbacks.onProjectSaved || noop;
	const onProjectValidationFailed = callbacks.onProjectValidationFailed || noop;
	const onProjectFailed = callbacks.onProjectFailed || noop;
	let projectId = 0;
	if (projectInfo !== undefined) {
		projectId = projectInfo.id;
	} else if (currentProject !== undefined && currentProject.project.id !== undefined) {
		projectId = currentProject.project.id;
	}

	const dataJson = {
		id: projectId,
		projectEly: currentProject.project.ely,
		status: currentProject.project.statusCode,
		name: data[0].value,
		startDate: data[1].value,
		additionalInfo: data[2].value,
		reservedPartList: _.map(_.filter(getReservedParts(), function (part) {
			return !_.isUndefined(part.currentLength, part.currentEly);
		}), function (part) {
			return {
				discontinuity: (part.currentDiscontinuity),
				evk: (part.currentEvk),
				roadLength: (part.currentLength),
				roadNumber: part.roadNumber,
				roadPartId: 0,
				roadPartNumber: part.roadPartNumber,
				startingLinkId: part.startingLinkId
			};
		}),
		formedPartList: _.map(_.filter(getFormedParts(), function (part) {
			return !_.isUndefined(part.newLength, part.newEly);
		}), function (part) {
			return {
				discontinuity: (part.newDiscontinuity),
				evk: (part.newEvk),
				roadLength: (part.newLength),
				roadNumber: part.roadNumber,
				roadPartId: 0,
				roadPartNumber: part.roadPartNumber,
				startingLinkId: part.startingLinkId
			};
		}),
		resolution: resolution
	};

	saveRoadAddressProject(dataJson, function (result) {
		if (result.success) {
			projectInfo = {
				id: result.project.id,
				additionalInfo: result.project.additionalInfo,
				status: result.project.status,
				startDate: result.project.startDate,
				publishable: false
			};
			currentProject = result;
			setAndWriteProjectErrorsToUser(result.projectErrors);
			setReservedParts(result.reservedInfo);
			setFormedParts(result.formedInfo);
			onProjectSaved(result);
		} else {
			onProjectValidationFailed(result.errorMessage);
		}
	}, function () {
		onProjectFailed();
	});
}

export function revertChangesRoadlink(links) {
	if (!_.isEmpty(links)) {
		const coordinates = getUserGeoLocation();
		const revertIds = _.uniq(links.filter(l => l.id > 0).map(l => l.id));
		const revertLinkIds = _.uniq(links.map(l => l.linkId).filter(Boolean));
		const data = {
			projectId: currentProject.project.id,
			roadNumber: links[0].roadNumber,
			roadPartNumber: links[0].roadPartNumber,
			links: _.map(links, function (link) {
				return { id: link.id, linkId: link.linkId, status: link.status };
			}),
			coordinates: coordinates
		};
		lockProjectLinks(revertIds, revertLinkIds);
		return new Promise(function (resolve) {
			revertChangesRoadlinkRequest(data, function (response) {
				if (response.success) {
					dirtyProjectLinkIds = [];
					publishableProject = response.publishable;
					setAndWriteProjectErrorsToUser(response.projectErrors);
					setFormedParts(response.formedInfo);
					resolve(projectLinkOperationSuccess('reverted', response));
				} else {
					unlockProjectLinks();
					resolve(projectLinkOperationFailure(response.errorMessage, response));
				}
			});
		});
	}

	return null;
}

const createOrUpdate = function (dataJson) {
	const hasLinks = !_.isEmpty(dataJson.linkIds) || !_.isEmpty(dataJson.ids);
	const hasProject = typeof dataJson.projectId !== 'undefined' && dataJson.projectId !== 0;
	const hasValidRoadPart = dataJson.roadNumber !== 0 && dataJson.roadPartNumber !== 0;

	if (!hasLinks || !hasProject) {
		return Promise.resolve(
			projectLinkOperationFailure('Virhe linkin tallentamisessa')
		);
	}

	if (!hasValidRoadPart) {
		return Promise.resolve(projectLinkOperationFailure('Virheellinen tie tai tieosanumero'));
	}

	resetEditedDistance();

	const ids = dataJson.ids;
	const isCreate =
		dataJson.roadAddressChangeType === RoadAddressChangeType.New.value &&
		ids.length === 0;
	const operation = isCreate ? 'created' : 'updated';
	const backendOperation = isCreate
		? createProjectLinks
		: updateProjectLinks;

	lockProjectLinks(ids, dataJson.linkIds);

	return new Promise(function (resolve) {
		backendOperation(dataJson, function (successObject) {
			if (!successObject.success) {
				unlockProjectLinks();
				resolve(projectLinkOperationFailure(successObject.errorMessage, successObject));
				return;
			}

			publishableProject = successObject.publishable;
			setAndWriteProjectErrorsToUser(successObject.projectErrors);
			setFormedParts(successObject.formedInfo);
			resolve(projectLinkOperationSuccess(operation, successObject));
		});
	});
};

export function saveProjectLinks(changedLinks, statusCode, touchedEndDistance, formData = null) {
	const validUserGivenAddrMValues = function (linkId, userEndAddr) {
		if (!_.isUndefined(userEndAddr) && userEndAddr !== null) {
			const roadPartIds = getMultiProjectLinks(linkId);
			const roadPartLinks = getProjectLink(_.map(roadPartIds, function (road) {
				return road;
			}));
			const startAddrFromChangedLinks = _.minBy(_.map(roadPartLinks, function (link) {
				return link.getData().addrMRange.start;
			}));
			const userDiffFromChangedLinks = userEndAddr - startAddrFromChangedLinks;
			const roadPartGeometries = _.map(roadPartLinks, function (roadPart) {
				return roadPart.getData().points;
			});
			const roadPartLength = _.reduce((roadPartGeometries), function (length, geom) {
				return GeometryUtils.geometryLength(geom) + length;
			}, 0.0);
			return (userDiffFromChangedLinks >= (roadPartLength * (1 - ALLOWED_ADDR_M_VALUE_PERCENTAGE))) && (userDiffFromChangedLinks <= (roadPartLength * (1 + ALLOWED_ADDR_M_VALUE_PERCENTAGE)));
		}
		return true;
	};

	const newAndOtherLinks = _.partition(changedLinks, function (l) {
		return l.id === 0;
	});
	const newLinks = newAndOtherLinks[0];
	const otherLinks = newAndOtherLinks[1];

	const linkIds = _.uniq(_.map(newLinks, function (t) {
		if (t.linkId) {
			return t.linkId;
		}
		return 0;
	}));

	const ids = _.uniq(_.map(otherLinks, function (t) {
		if (t.id) {
			return t.id;
		}
		return 0;
	}));

	const projectId = projectInfo.id;
	const coordinates = getUserGeoLocation();
	const roadAddressProjectForm = $('#roadAddressProjectForm');
	const endDistance = formData ? { value: formData.endDistance } : ($('#endDistance')[0] || null);

	const getFormValue = (selector) => {
		if (formData && formData[selector] !== undefined) return formData[selector];
		const el = roadAddressProjectForm.find(selector)[0];
		return el ? el.value : null;
	};

	const reversed = _.chain(changedLinks).map(function (c) {
		return c.reversed;
	}).reduceRight(function (a, b) {
		return a || b;
	}).value();
	let userDefinedEndAddressM = null;
	if (endDistance && touchedEndDistance) {
		userDefinedEndAddressM = (isNaN(Number(endDistance.value)) ? null : Number(endDistance.value));
	}

	const dataJson = {
		ids: ids,
		linkIds: linkIds,
		roadAddressChangeType: statusCode,
		projectId: projectId,
		roadNumber: Number(getFormValue('#tie')),
		roadPartNumber: Number(getFormValue('#osa')),
		trackCode: Number(getFormValue('#trackCodeDropdown')),
		discontinuity: Number(getFormValue('#discontinuityDropdown')),
		roadEly: Number(0),
		roadEvk: Number(getFormValue('#elinvoimakeskus')),
		roadLinkSource: Number(_.head(changedLinks).roadLinkSource),
		administrativeClass: Number(getFormValue('#administrativeClassDropdown')),
		userDefinedEndAddressM: userDefinedEndAddressM,
		coordinates: coordinates,
		roadName: getFormValue('#roadName'),
		reversed: reversed
	};

	if (dataJson.trackCode === Track.Unknown.value) {
		new ConfirmPopup('Tarkista ajoratakoodi', { type: 'alert' });
		return null;
	}

	const changedLink = _.chain(changedLinks).uniq().sortBy(function (cl) {
		return cl.endAddressM;
	}).last().value();
	const isNewRoad = changedLink.status === RoadAddressChangeType.New.value;

	const validUserEndAddress = !validUserGivenAddrMValues(_.head(dataJson.ids || dataJson.linkIds), dataJson.userDefinedEndAddressM);
	if (isNewRoad && (editedEndDistance || editedBeginDistance) && validUserEndAddress) {
		return new Promise(function (resolve) {
			new ConfirmPopup('Antamasi pituus eroaa yli 20% prosenttia geometrian pituudesta, haluatko varmasti tallentaa tämän pituuden?', {
				successCallback: function () {
					createOrUpdate(dataJson).then(resolve);
				},
				closeCallback: function () {
					Spinner.hide();
					resolve(null);
				}
			});
		});
	} else {
		return createOrUpdate(dataJson);
	}
}

export function createProject(data, resolution, callbacks = {}) {
	const onProjectSaved = callbacks.onProjectSaved || noop;
	const onProjectValidationFailed = callbacks.onProjectValidationFailed || noop;
	const onProjectFailed = callbacks.onProjectFailed || noop;
	const roadPartList = _.map(reservedParts, function (part) {
		return {
			roadNumber: part.roadNumber,
			roadPartNumber: part.roadPartNumber,
			evk: (part.newEvk ? part.newEvk : part.currentEvk)
		};
	});

	const dataJson = {
		id: 0,
		status: 1,
		name: data[0].value,
		startDate: data[1].value,
		additionalInfo: data[2].value,
		reservedPartList: roadPartList,
		resolution: resolution
	};

	createRoadAddressProject(dataJson, function (result) {
		if (result.success) {
			projectInfo = {
				id: result.project.id,
				additionalInfo: result.project.additionalInfo,
				status: result.project.status,
				startDate: result.project.startDate,
				publishable: false
			};
			currentProject = result;
			setAndWriteProjectErrorsToUser(result.projectErrors);
			setReservedParts(result.reservedInfo);
			setFormedParts(result.formedInfo);
			onProjectSaved(result);
		} else {
			onProjectValidationFailed(result.errorMessage);
		}
	}, function () {
		onProjectFailed();
	});
}

export function deleteProject(projectId, callbacks = {}) {
	const onProjectDeleteFailed = callbacks.onProjectDeleteFailed || noop;
	const onProjectFailed = callbacks.onProjectFailed || noop;
	deleteRoadAddressProject(projectId, function (result) {
		if (result.success) {
			currentProject = undefined;
		} else {
			onProjectDeleteFailed(result.errorMessage);
		}
	}, function () {
		onProjectFailed();
	});
}

export function changeNewProjectLinkDirection(projectId, selectedLinks, callbacks = {}) {
	const onChangeProjectDirectionClicked = callbacks.onChangeProjectDirectionClicked || noop;
	const onChangeDirectionFailed = callbacks.onChangeDirectionFailed || noop;
	Spinner.show();
	const links = _.filter(selectedLinks, function (link) {
		return link.status !== RoadAddressChangeType.Terminated.value;
	});
	const coordinates = getUserGeoLocation();
	const dataJson = {
		projectId: projectId,
		roadNumber: selectedLinks[0].roadNumber,
		roadPartNumber: selectedLinks[0].roadPartNumber,
		links: links,
		coordinates: coordinates
	};
	resetEditedDistance();
	directionChangeNewRoadlink(dataJson, function (successObject) {
		if (successObject.success) {
			setAndWriteProjectErrorsToUser(successObject.projectErrors);
			onChangeProjectDirectionClicked(successObject);
		} else {
			onChangeDirectionFailed(successObject.errorMessage);
			Spinner.hide();
		}
	});
}

export function publishProject(callbacks = {}) {
	const onProjectSentSuccess = callbacks.onProjectSentSuccess || noop;
	const onProjectSentFailed = callbacks.onProjectSentFailed || noop;
	sendProjectChangesToViite(
		projectInfo.id,
		function (result) {
			if (result.sendSuccess) {
				onProjectSentSuccess(result);
			} else {
				onProjectSentFailed(result.errorMessage);
			}
		},
		function (result) {
			onProjectSentFailed(result.status);
		}
	);
}

function arrayIntersection(a, b, areEqualFunction) {
	return _.filter(a, function (aElem) {
		return _.some(b, function (bElem) {
			return areEqualFunction(aElem, bElem);
		});
	});
}

const addToReservedPartList = function (queryResult) {
	const qRoadParts = [];
	_.each(queryResult.reservedInfo, function (row) {
		qRoadParts.push(row);
	});

	const sameElements = arrayIntersection(qRoadParts, reservedParts, function (arrayarow, arraybrow) {
		return arrayarow.roadNumber === arraybrow.roadNumber && arrayarow.roadPartNumber === arraybrow.roadPartNumber;
	});
	_.each(sameElements, function (row) {
		_.remove(qRoadParts, row);
	});
	_.each(qRoadParts, function (row) {
		reservedParts.push(row);
	});
};

export function setDirty(editedRoadLinks) {
	dirtyProjectLinkIds = editedRoadLinks;
}

export function getDirty() {
	return dirtyProjectLinkIds;
}

export function getReservedParts() {
	return reservedParts;
}

export function getFormedParts() {
	return formedParts;
}

export function getRoadAddressesFromFormedRoadPart(roadNumber, roadPartNumber) {
	return _.map(_.filter(formedParts, function (part) {
		return part.roadNumber.toString() === roadNumber && part.roadPartNumber.toString() === roadPartNumber;
	}), 'roadAddresses');
}

export function setReservedParts(list) {
	reservedParts = list;
}

export function setFormedParts(list) {
	formedParts = list;
}

export function setAndWriteProjectErrorsToUser(errors) {
	setProjectErrors(errors);
}

export function setProjectErrors(errors) {
	projectErrors = errors;
}

export function getProjectErrors() {
	return projectErrors;
}

export function setTmpDirty(editRoadLinks) {
	dirtyProjectLinks = editRoadLinks;
}

export function getTmpDirty() {
	return dirtyProjectLinks;
}

export function isDirty() {
	return dirtyProjectLinks.length > 0;
}

export function startProject(projectId, onProjectFetched = function () {}) {
	return getProjectsWithLinksById(projectId, onProjectFetched);
}

export function handleValidationResponse(validationResult) {
	const reservationValidationSucceeded = validationResult.success === true || validationResult.success === 'ok';
	if (reservationValidationSucceeded) {
		addToReservedPartList(validationResult);
		return { success: true, validationResult: validationResult };
	}
	return { success: false, error: validationResult.error || validationResult.success, validationResult: validationResult };
}

export function markEditedBeginDistance() {
	editedBeginDistance = true;
}

export function markEditedEndDistance() {
	editedEndDistance = true;
}

export function getCurrentProject() {
	return currentProject;
}

export function setCurrentProject(project) {
	currentProject = project;
}

export function getPublishableStatus() {
	return publishableProject;
}

export function checkIfReserved(data, callbacks = {}) {
	const onProjectValidationSucceed = callbacks.onProjectValidationSucceed || noop;
	const onProjectValidationFailed = callbacks.onProjectValidationFailed || noop;
	return checkIfRoadpartReserved(
		data.roadNumber === '' ? 0 : parseInt(data.roadNumber),
		data.startPart === '' ? 0 : parseInt(data.startPart),
		data.endPart === '' ? 0 : parseInt(data.endPart),
		data.projectDate,
		data.projectId,
		function (validationResult) {
			const response = handleValidationResponse(validationResult);
			if (response.success) {
				onProjectValidationSucceed(validationResult);
			} else {
				onProjectValidationFailed(response.error);
			}
		}
	);
}

export function reOpenProjectById(projectId, callbacks = {}) {
	const onReOpenedProject = callbacks.onReOpenedProject || noop;
	const onFailed = callbacks.onFailed || noop;
	reOpenProject(projectId, function (successObject) {
		onReOpenedProject(successObject);
	}, function (errorObject) {
		onFailed(errorObject);
		if (errorObject.message) {
			new ConfirmPopup(errorObject.message.toString(), { type: 'alert' });
		} else {
			new ConfirmPopup(errorObject.statusText.toString(), { type: 'alert' });
		}
		Spinner.hide();
		console.error('Error at deleting rotatingId: ' + errorObject);
	});
}

const removeRenumberedPart = function (roadNumber, roadPartNumber) {
	setFormedParts(_.filter(getFormedParts(), function (part) {
		let reNumberedPart = false;
		if (part.roadAddresses && part.roadAddresses.length > 0) {
			for (let i = 0; i < part.roadAddresses.length; ++i) {
				const ra = part.roadAddresses[i];
				reNumberedPart = (ra.roadAddressNumber.toString() === roadNumber.toString() &&
					ra.roadAddressPartNumber.toString() === roadPartNumber.toString()) && ra.isNumbering;
				if (reNumberedPart) {
					break;
				}
			}
		}
		return !reNumberedPart;
	}));
};

export function removeReservedPart(roadNumber, roadPartNumber) {
	if (currentProject) {
		currentProject.isDirty = true;
	}
	setReservedParts(_.filter(getReservedParts(), function (part) {
		return part.roadNumber.toString() !== roadNumber.toString() || part.roadPartNumber.toString() !== roadPartNumber.toString();
	}));
	removeRenumberedPart(roadNumber, roadPartNumber);
}

export function removeFormedPart(roadNumber, roadPartNumber) {
	if (currentProject) {
		currentProject.isDirty = true;
	}
	_.each(getRoadAddressesFromFormedRoadPart(roadNumber, roadPartNumber), function (roadAddresses) {
		_.each(roadAddresses, function (ra) {
			removeFormedPart(ra.roadAddressNumber, ra.roadAddressPartNumber);
		});
	});
	setFormedParts(_.filter(getFormedParts(), function (part) {
		return part.roadNumber.toString() !== roadNumber.toString() || part.roadPartNumber.toString() !== roadPartNumber.toString();
	}));
}

export function openProject(result) {
	clearRoadAddressProjects();
	currentProject = result;
	projectInfo = { id: result.project.id, publishable: result.publishable };
	publishableProject = result.publishable;
	setReservedParts(result.reservedInfo || []);
	setFormedParts(result.formedInfo || []);
	setProjectErrors(result.projectErrors);
}