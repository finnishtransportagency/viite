/*
- ProjectMenu: Orchestrates project workflow via MenuContainer.
- Manages state transitions (CONFIGURATION → ROAD_ADDRESSING → LINK_EDIT)
- and delegates rendering to child components (ProjectDetailsForm, ProjectActionMenu, ProjectLinkEditor).
- Uses MenuContainer's setHeader(), setBody(), setFooter() for clean content updates.
 */
import { ConfirmPopup } from '@components/modals/ConfirmPopup.js';
import { ProjectLinkEditor } from './project-link-editor/ProjectLinkEditor.js';
import { Spinner } from '@components/spinner/Spinner.js';
import { ProjectActionMenu } from './project-action-menu/ProjectActionMenu.js';
import { ProjectDetailsForm } from './project-details/ProjectDetailsForm.js';
import { showToast } from '@components/toast/Toast.js';
import { setMainMenuState } from '@view/MainMenu.js';
import { selectLayer } from '@model/ApplicationModel.js';
import { fetchProjectLinks, clearOnProjectClose as clearProjectLinkLayer } from '@view/map/layers/ProjectLinkLayer.js';
import { clearLinkPropertyLayer, highlightProject } from '@view/map/layers/LinkPropertyLayer.js';
import { getNavigation } from '@router.js';
import {
  clearRoadAddressProjects,
  getReservedParts,
  getFormedParts,
  setCurrentProject,
  setAndWriteProjectErrorsToUser,
  getProjectsWithLinksById,
  getAllProjectLinks,
  getCurrentProject,
  setReservedParts,
  setFormedParts
} from '@model/ProjectCollection.js';
import { clearSelection, setDirty } from '@model/SelectedProjectLink.js';

const States = {
	CONFIGURATION:   'CONFIGURATION',
	ROAD_ADDRESSING: 'ROAD_ADDRESSING',
	LINK_EDIT:       'LINK_EDIT'
};

let updateProjectMenuBridge = function () {};
export function updateProjectMenu(selected) { return updateProjectMenuBridge(selected); }

let openProjectActionMenuBridge = function () {};
export function openProjectActionMenu(proj) { return openProjectActionMenuBridge(proj); }

export function ProjectMenu(containerSelector, options = {}) {
	const rootElement = $(containerSelector || '#menu-container');
	const menu = options.menu || null;
	let activeProjectChangeTable = options.projectChangeTable;
	let activeActionMenu = null;

	const hideProjectChangeTable = function () {
		if (!activeProjectChangeTable || typeof activeProjectChangeTable.hide !== 'function') return;
		activeProjectChangeTable.hide();
	};

	const clearSelectedProjectLinks = () => {
		clearSelection();
		setDirty(false);
	};

	const closeProjectMenu = (closeOptions = {}) => {
		const noSave = typeof closeOptions === 'boolean'
			? closeOptions
			: Boolean(closeOptions && closeOptions.noSave);

		// Reset component state
		currentState = States.CONFIGURATION;
		project.data = null;
		project.isNew = false;
		editFlag = false;
		additionalData = { selectedLinks: [] };
		roadAddressingState = { hasErrors: false, changeTableOpen: false, recalculated: false, publishable: false };

		// Restore main UI state
		setMainMenuState('main');
		hideProjectChangeTable();
		clearRoadAddressProjects();
		clearLinkPropertyLayer();
		clearProjectLinkLayer();
		clearSelectedProjectLinks();

		// If selected layer already says linkProperty, force a transition cycle
		// so layer listeners run and project-mode visuals/interactions are cleared.

		selectLayer('roadAddressProject', false, noSave);
		selectLayer('linkProperty', true, noSave);
	};

	// --- State & Project Management ---
	let currentState = States.CONFIGURATION;
    
	let editFlag = false;
	const project = { data: null, isNew: true };

	let additionalData = {
		selectedLinks: []
	};

	let roadAddressingState = {
		hasErrors: false,
		changeTableOpen: false,
		recalculated: false,
		publishable: false
	};

	const syncRoadAddressingState = function (newState) {
		roadAddressingState = Object.assign({}, roadAddressingState, newState || {});
	};

	const render = function () {
		let contentHtml = '';
		let footerHtml = '';
		let childInstance = null;

		switch (currentState) {
		case States.CONFIGURATION: {
			const detailsForm = new ProjectDetailsForm({
				closeProjectMenu: closeProjectMenu,
				continueToActions: (actionData) => {
					updateUI(States.ROAD_ADDRESSING, actionData.project, false);
				},
				mainMenu: options.mainMenu,
				projectCollection: options.projectCollection,
				map: options.map,
				projectMenuInstance: {
					setState: (newState, newData = project.data, newIsNew = project.isNew, data = additionalData) => updateUI(newState, newData, newIsNew, data)
				}
			});

			const reservedParts = getReservedParts();
			const formedParts = getFormedParts();

			const reservedHtml = detailsForm.roadPartList(reservedParts, 'reserved');
			const formedHtml = detailsForm.roadPartList(formedParts, 'formed');

			contentHtml = detailsForm.renderForm(project.data, project.isNew, reservedHtml, formedHtml);
			footerHtml = detailsForm.renderFooter(project.data, editFlag);
			childInstance = detailsForm;
			break;
		}

		case States.ROAD_ADDRESSING: {
			if (roadAddressingState.hasFormedLinks === undefined) {
				const links = getAllProjectLinks();

        if (links.length > 0) {
					// Recalculate is allowed only when every project link has been processed.
					syncRoadAddressingState({ hasFormedLinks: links.every(l => l.status !== 0) });
				}
			}

			const actionMenu = new ProjectActionMenu({
				...options,
				project: project.data,
				mainMenu: options.mainMenu,
				closeProjectMenu: closeProjectMenu,
				initialState: roadAddressingState,
				isActive: () => currentState === States.ROAD_ADDRESSING && activeActionMenu === actionMenu,
				onStateChange: syncRoadAddressingState,
				onProjectSentSuccess: onProjectSentSuccess,
				onProjectSentFailed: onProjectSentFailed
			});
			activeActionMenu = actionMenu;
			activeProjectChangeTable = actionMenu.getProjectChangeTable();

			contentHtml = actionMenu.renderContent();
			footerHtml = actionMenu.renderFooter();
			childInstance = actionMenu;
			break;
		}

		case States.LINK_EDIT: {
			const projectLinkEditor = new ProjectLinkEditor(options.canUseDevTools);
			contentHtml = projectLinkEditor.render(
				project.data, 
				additionalData.selectedLinks, 
				additionalData.errorMessage
			);

			footerHtml = projectLinkEditor.renderFooter();
			childInstance = projectLinkEditor;
			break;
		}

		default:
			console.warn("ProjectMenu: Unknown state encountered", currentState);
			break;
		}

		// Update MenuContainer with fresh content from child component
		menu.setHeader(renderTitle(), () => {
			if (childInstance && typeof childInstance.requestClose === 'function') {
				childInstance.requestClose(closeProjectMenu);
			} else {
				closeProjectMenu();
			}
		});
		menu.setBody(contentHtml);
		menu.setFooter(footerHtml);
		// Bind event handlers to newly rendered DOM (disposable pattern)
		bindInternalEvents(childInstance);
	};

	const renderTitle = () => {
		if (!project.data || !project.data.name) {
			return 'Uusi tieosoiteprojekti';
		}

		if (currentState === States.CONFIGURATION) {
			return project.data.name;
		}

		return `${project.data.name} <i id="editProjectSpan" class="btn-pencil-edit fas fa-pencil-alt"></i>`;
	};

	const bindInternalEvents = function (activeChild) {
		// Always work with fresh DOM references (disposable pattern)
		// Unbind any previous listeners before binding new ones
		const editSpan = rootElement.find('#editProjectSpan');
		editSpan.off('click').on('click', () => {
			hideProjectChangeTable();
			syncRoadAddressingState({ changeTableOpen: false });
			selectLayer('roadAddressProject', true, false);

			const projectId = project.data && project.data.id;
			if (projectId) {
				Spinner.show();
				getProjectsWithLinksById(projectId)
					.then((result) => {
						editFlag = true;
						onOpenProject(result);
					})
					.catch(() => {
						Spinner.hide();
						editFlag = true;
						updateUI(States.CONFIGURATION, project.data, false);
					});
				return;
			}

			editFlag = true;
			updateUI(States.CONFIGURATION, project.data, false);
		});

		// Delegate child-specific event binding
		if (activeChild && typeof activeChild.bindEvents === 'function') {
			if (currentState === States.CONFIGURATION) {
				activeChild.bindEvents(project.data);
			} else if (currentState === States.LINK_EDIT) {
				activeChild.bindEvents(
					project.data,
					additionalData.selectedLinks,
					options.projectCollection,
					options.projectChangeTable,
					{
						projectCollection: options.projectCollection,
						projectLinkLayer: options.projectLinkLayer,
						selectedProjectLinkProperty: options.selectedProjectLinkProperty,
						onChangeDirectionFailed: onChangeDirectionFailed
					}
				);
			} else {
				activeChild.bindEvents();
			}
		}
	};

	const updateUI = (newState, newData = project.data, newIsNew = project.isNew, data = additionalData) => {
		// Validate that the state exists in our States object
		if (!Object.values(States).includes(newState)) {
			console.error("Invalid UI State transition attempt:", newState);
			return;
		}

		const previousState = currentState;
		currentState = newState;
		project.data = newData;
		project.isNew = newIsNew;
		additionalData = data;

		// Trigger map refresh when entering ROAD_ADDRESSING state, but only if we weren't already in that state.
		if (newState === States.ROAD_ADDRESSING && previousState !== States.ROAD_ADDRESSING) {
			fetchProjectLinks();
		}

		render();
	};

	// --- Listeners ---
	const updateProjectMenuInternal = function (selected) {
		const currentProject = getCurrentProject();
		if (currentProject) {
			hideProjectChangeTable();
			syncRoadAddressingState({ changeTableOpen: false, recalculated: false, publishable: false });
			updateUI(States.LINK_EDIT, currentProject.project, false, { selectedLinks: selected });
		}
	};

	updateProjectMenuBridge = updateProjectMenuInternal;

	const onProjectSentSuccess = function () {
		showToast('Muutoksia viedään tieosoiteverkolle.', { type: 'success' });
		closeProjectMenu();
	};

	const onProjectSentFailed = function (error) {
		new ConfirmPopup(error, {
			type: 'alert',
			okButtonLbl: 'OK'
		});
	};

	const onChangeDirectionFailed = function (error) {
		new ConfirmPopup(error, {
			type: 'alert',
			okButtonLbl: 'OK'
		});
	};

	const onOpenProject = function (result) {
		project.data = result.project;
		project.isNew = false;
		syncRoadAddressingState({ hasFormedLinks: undefined });
    highlightProject(project.data.id);

		setAndWriteProjectErrorsToUser(result.projectErrors || []);
		clearRoadAddressProjects();
		setCurrentProject(result);
		setReservedParts(result.reservedInfo || []);
		setFormedParts(result.formedInfo || []);

		updateUI(States.CONFIGURATION, project.data, false);

		if (!_.isUndefined(project.data)) {
			getNavigation().navigateToSelectedProject(result.linkId, project.data);
		}
		Spinner.hide();
	};

  const openProjectActionMenuInternal = function (proj = project.data) {
		hideProjectChangeTable();
		syncRoadAddressingState({ changeTableOpen: false });
		updateUI(States.ROAD_ADDRESSING, proj, false);
	};

	openProjectActionMenuBridge = openProjectActionMenuInternal;

	return {
		openProject: onOpenProject,
    openProjectActionMenu: openProjectActionMenuInternal,
		updateProjectMenu: updateProjectMenuInternal,
		showProjectDetails: (proj, isNew) => updateUI(States.CONFIGURATION, proj, isNew),
		showRoadAddressing: (proj) => updateUI(States.ROAD_ADDRESSING, proj, false),
		setState: (newState, newData = project.data, newIsNew = project.isNew, data = additionalData) => updateUI(newState, newData, newIsNew, data),
		clear: () => { 
			currentState = States.CONFIGURATION; 
			project.data = null;
			project.isNew = false;
			rootElement.empty(); 
		},
		closeProjectMenu: closeProjectMenu
	};
}