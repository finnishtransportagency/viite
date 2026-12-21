import { eventbus } from "@utils/eventbus.js";

// ApplicationModel manages global application state, including selected layer, user session data, and road visibility settings. 
// It provides functions to get and set these states, and triggers events on changes for other components to react accordingly.

const state = {
	selectedLayer: undefined,
	roadsVisibility: true,
	sessionUsername: "",
	sessionUserRoles: "",
  startupParameters: undefined
};

function getRoadVisibility() {
	return state.roadsVisibility;
}

function setRoadVisibility(visible) {
	state.roadsVisibility = visible;
}

function getSelectedLayer() {
	return state.selectedLayer;
}

function getSessionUsername() {
	return state.sessionUsername;
}

function getSessionUserRoles() {
	return state.sessionUserRoles;
}

function setUserData(userData) {
	state.sessionUsername = userData.userName;
	state.sessionUserRoles = userData.roles;
}

function setStartupParameters(startupParameters) {
	state.startupParameters = startupParameters;
}

function getStartupParameters() {
	return state.startupParameters;
}

function selectLayer(layer, toggleStart) {

	if (layer !== state.selectedLayer) {
		const previousLayer = state.selectedLayer;
		state.selectedLayer = layer;
		eventbus.trigger("layer:selected", layer, previousLayer, toggleStart);
	}
}

export {
	getRoadVisibility,
	setRoadVisibility,
	selectLayer,
	getSelectedLayer,
	getSessionUsername,
	getSessionUserRoles,
	setUserData,
	setStartupParameters,
	getStartupParameters
};