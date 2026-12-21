/*
 * ProjectDetailsForm: Configuration form for project metadata (name, start date, additional info).
 * Manages project creation and editing, road part reservations, and table displays.
 * Tracks unsaved changes state and integrates with ProjectMenu for state transitions.
 * Component is rebuilt on each show() to support disposable lifecycle pattern.
 */
import { button } from '@components/button/Button.js';
import { ConfirmPopup } from '@components/modals/ConfirmPopup.js';
import { DatePicker } from '@components/date-picker/DatePicker.js';
import { numberInput } from '@components/number-input/NumberInput.js';
import { Spinner } from '@components/spinner/Spinner.js';
import { showToast } from '@components/toast/Toast.js';
import { ValidationUtils } from './ValidationUtils.js';
import { ViiteEnumerations } from '@utils/ViiteEnumerations.js';
import { selectLayer } from '@model/ApplicationModel.js';
import { fetchProjectLinks, openRoadAddressProject } from '@view/map/layers/ProjectLinkLayer.js';
import { refreshRoadLayer } from '@view/map/layers/RoadLayer.js';
import { getCurrentProject, createProject, saveProject, deleteProject, checkIfReserved, getReservedParts, getFormedParts, setReservedParts, setFormedParts, getRoadAddressesFromFormedRoadPart } from '@model/ProjectCollection.js';

export function ProjectDetailsForm(callbacks = {}) {
	let startDatePicker = null;
	const map = callbacks.map;
    
	// Track unsaved changes state
	let projectHasUnsavedChanges = false;
	let projectValidationFailedHandler = null;
	let projectFailedHandler = null;
	let formProject = null;

	const deleteRoadPartButton = function (roadNumber, roadPartNumber, selector) {
		return `
        <button class="delete btn-delete ${selector} delete-btn" 
          data-roadNumber="${roadNumber}" 
          data-roadPartNumber="${roadPartNumber}">
          <i class="fas fa-trash-alt fa-lg"></i>
        </button>`;
	};

	const roadPartList = function (list, type) {
		if (!list || !Array.isArray(list)) return '';
		const isReserved = type === 'reserved';
		const selector = isReserved ? 'reservedList' : 'formedList';
		const props = isReserved ? 
			{ length: 'currentLength', disc: 'currentDiscontinuity', evk: 'currentEvk' } : 
			{ length: 'newLength',    disc: 'newDiscontinuity',      evk: 'newEvk'     };

		return _.map(list, (line, _index) => {
			const lengthVal = line[props.length];
			if (_.isUndefined(lengthVal)) return '';

			return `
          <tr class="form-reserved-roads-list road-table-row">
            <td class="road-table-cell-center road-table-cell-no-wrap">${line.roadNumber || ''}</td>
            <td class="road-table-cell-center road-table-cell-no-wrap">${line.roadPartNumber || ''}</td>
            <td class="road-table-cell-center">${lengthVal || ''}</td>
            <td class="road-table-cell-center">${line[props.disc] || ''}</td>
            <td class="road-table-cell-center">${line[props.evk] || ''}</td>
            <td class="road-table-cell-delete">
              ${deleteRoadPartButton(line.roadNumber, line.roadPartNumber, selector)}
            </td>
          </tr>`;
		}).join('');
	};

	const generateTableStructure = function (id, title, rowsHtml) {
		return `
        <div class="form-result">
          <label class="form-result-label">${title}</label>
          <table class="table road-table">
            <colgroup>
              <col class="col-10">
              <col class="col-10">
              <col class="col-17-5">
              <col class="col-25">
              <col class="col-25">
              <col class="col-5">
            </colgroup>
            <thead class="road-table-header">
              <tr class="road-table-row">
                <th class="road-table-cell-center road-table-cell-no-wrap">TIE</th>
                <th class="road-table-cell-center road-table-cell-no-wrap">OSA</th>
                <th class="road-table-cell-center road-table-cell-no-wrap">PITUUS</th>
                <th class="road-table-cell-center">JATKUU</th>
                <th class="road-table-cell-center">ELINVOIMAKESKUS</th>
                <th class="road-table-cell"></th> 
              </tr>
            </thead>
            <tbody id="${id}" class="road-table-body">
              ${rowsHtml || ''}
            </tbody>
          </table>
        </div>`;
	};

	const renderForm = function (project, isNewProject, reservedRoadsHtml, formedRoadsHtml) {
		const createdAt = isNewProject ? '-' : `${project.createdBy} ${project.startDate}`;
		const modifiedAt = isNewProject ? '-' : `${project.modifiedBy} ${project.dateModified}`;
		if (startDatePicker) startDatePicker.destroy();
		startDatePicker = new DatePicker({
			id: 'projectStartDate',
			className: 'form-control required',
			containerClass: '', 
			value: project.startDate || '',
			required: true
		});

		const reservationControls = function() {
			return `
          <div class="reservation-container">
          <label class="reservation-label">Tieosat</label>
            <div class="reservation-column">
              <label>Tie</label>
              ${numberInput('tie', 5)}
            </div>

            <div class="reservation-column">
              <label>Aosa</label>
              ${numberInput('aosa', 3)}
            </div>

            <div class="reservation-column">
              <label>Losa</label>
              ${numberInput('losa', 3)}
            </div>

            ${button({ id: 'reserve-button', label: 'Varaa', className: 'btn-primary btn-reserve', disabled: true, onClick: () => reserveRoadForProject(project) })}
          </div>
        `;
		};

		const metadataForm = (projectData) => {
			const info = projectData.additionalInfo || "";
        
			return `
          <form id="roadAddressProject" class="metadata-form">
            <div class="form-row">
              <div class="form-group field-name">
                <label>*Nimi</label>
                <input autocomplete="off" type="text" class="form-control required" id="nimi" maxlength="32" value="${projectData.name || ''}"/>
              </div>
              <div class="form-group field-date">
                <label>*Alkupvm</label>
                ${startDatePicker.render()}
              </div>
            </div>

            <div class="form-group">
              <label class="control-label">Lisätiedot</label>
              <textarea class="form-control large-input" id="lisatiedot">${info}</textarea>
            </div>
          </form>
        `;
		};
                  
		return `
        <div class="form-dark">

          <div class="metadata-container">
            <p>Lisätty järjestelmään : ${createdAt}</p>
            <p>Muokattu viimeksi : ${modifiedAt}</p>
          </div>

          ${metadataForm(project)}
          ${reservationControls()}
          ${generateTableStructure('reservedRoads', 'PROJEKTIIN VARATUT TIEOSAT', reservedRoadsHtml)}
          
          ${!isNewProject ? `
            <div class="new-reserved-roads">
              ${generateTableStructure('newReservedRoads', 'PROJEKTISSA MUODOSTETUT TIEOSAT', formedRoadsHtml)}
            </div>
          ` : ''}
        </div>`;
	};

	const renderFooter = function (project, isEditMode = false) {
		const ProjectStatus = ViiteEnumerations.ProjectStatus;
		const isProjectPublished = isPublishedProject(project);
		const isFormIncomplete = !(project && project.name && project.startDate);
		const isNewProject = project.name === '';
		const isProjectNotEditable = !isProjectEditable(project) && !isNewProject;
		const isSaveDisabled = isProjectPublished || isFormIncomplete || !projectHasUnsavedChanges || isProjectNotEditable;
		const showDelete = !isNewProject && ![ProjectStatus.Accepted.value, ProjectStatus.InUpdateQueue.value, ProjectStatus.UpdatingToRoadNetwork.value].includes(project.statusCode);
		const actionButton = (isNewProject || !isEditMode)
			? button({ id: 'generalNext', label: 'Jatka toimenpiteisiin', className: 'save btn-primary btn-save action-button', disabled: isFormIncomplete, onClick: () => handleActionButtonClick(project) })
			: button({ id: 'saveProject', label: 'Tallenna', className: 'save btn-primary btn-save action-button', disabled: isSaveDisabled, onClick: () => handleActionButtonClick(project) });
      
		const cancelButton = (isNewProject || !isEditMode)
			? button({ id: 'saveAndCancelDialogue', label: 'Poistu', className: 'cancel btn-cancel', onClick: () => { exitToMainMenu(project); } })
			: button({ id: 'cancelEdit', label: 'Peruuta', className: 'cancel btn-cancel', onClick: () => { cancelEdit(project); } });
      
		return `
        <div class="footer-project-details ${!showDelete ? 'no-delete' : ''}" id="actionButtons">
          ${showDelete ? `<span id="deleteProjectSpan" class="deleteSpan">POISTA PROJEKTI <i id="deleteProject_${project.id}" class="fas fa-trash-alt" value="${project.id}"></i></span>` : ''}
          <div class="footer-right-actions">
            ${actionButton}
            ${cancelButton}
          </div>
        </div>`;
	};

  const confirmUnsavedChanges = function (onContinue, project) {
    if (!projectHasUnsavedChanges) {
      onContinue();
      return;
    }

    new ConfirmPopup('Haluatko tallentaa tekemäsi muutokset?', {
      successCallback: function () {
        const projectData = { ...project };

        projectData.name = document.getElementById('nimi').value;
        projectData.startDate = document.getElementById('projectStartDate').value;
        projectData.additionalInfo = document.getElementById('lisatiedot').value;

        if (!projectData.name || !projectData.startDate) {
          new ConfirmPopup('Nimi ja alkupäivämäärä ovat pakollisia tietoja.', {
            type: 'alert',
            okButtonLbl: 'OK'
          });
          return;
        }

        const dateValidationMessage = getDateValidationMessage(projectData.startDate);
        if (dateValidationMessage) {
          showToast(dateValidationMessage, { type: 'warning' });
          return;
        }

        const formData = [
          { value: projectData.name },
          { value: projectData.startDate },
          { value: projectData.additionalInfo }
        ];

        const onProjectSaved = function (result) {
          Spinner.hide();

          if (!(result && result.success)) {
            new ConfirmPopup(getBackendErrorMessage(result, 'Projektin tallennus epäonnistui.'), {
              type: 'alert',
              okButtonLbl: 'OK'
            });
            return;
          }

          markAsSaved();

          const currentProjectState = getCurrentProject && getCurrentProject();
          const latestProject = result.project || (currentProjectState && currentProjectState.project) || projectData;

          onContinue(latestProject);
        };

        Spinner.show();
        const save = projectData.id ? saveProject : createProject;
        save(formData, map ? map.getView().getResolution() : null, {
          onProjectSaved,
          onProjectValidationFailed: projectValidationFailedHandler,
          onProjectFailed: projectFailedHandler
        });
      },
      closeCallback: onContinue
    });
  };

  const cancelEdit = function (project) {
    confirmUnsavedChanges(function (savedProject) {
      if (typeof callbacks.continueToActions === 'function') {
        callbacks.continueToActions({ project: savedProject || project });
      }
    }, project);
  };

  const exitToMainMenu = function () {
    confirmUnsavedChanges(function () {
      selectLayer('linkProperty', true, false);
      callbacks.closeProjectMenu();
    }, formProject);
  };

	const updateReserveButtonState = function () {
		const $reservationContainer = $('.reservation-container');
		const validationUtils = new ValidationUtils();
		const isRoadPartInvalidResult = validationUtils.isRoadPartInvalid($reservationContainer);
		const dateValue = $('#projectStartDate').val() || '';
		const hasDate = dateValue.trim() !== '';
		const dateRegex = /^\d{1,2}\.\d{1,2}\.\d{4}$/;
		const isDateValid = !hasDate || dateRegex.test(dateValue);
		const shouldDisable = isRoadPartInvalidResult || !hasDate || !isDateValid;
      
		$('#reserve-button').prop('disabled', shouldDisable);
	};

	const updateContinueButtonState = function (_project) {
		const nameValue = $('#nimi').val() || '';
		const dateValue = $('#projectStartDate').val() || '';
		const hasName = nameValue.trim() !== '';
		const hasDate = dateValue.trim() !== '';
		const isFormIncomplete = !hasName || !hasDate;
		const dateRegex = /^\d{1,2}\.\d{1,2}\.\d{4}$/;
		const isDateValid = !hasDate || dateRegex.test(dateValue);
		const shouldDisableButton = isFormIncomplete || !isDateValid;
		$('#generalNext').prop('disabled', shouldDisableButton);
	};

	const editableStatusCodes = [0, 1]; // ErrorInViite and Incomplete
    
	const isProjectEditable = function (projectData) {
		return projectData && 
        !_.isUndefined(projectData.statusCode) && 
        editableStatusCodes.includes(projectData.statusCode);
	};

	const isPublishedProject = function (projectData) {
		const ProjectStatus = ViiteEnumerations.ProjectStatus;
		return Boolean(
			projectData &&
        !_.isUndefined(projectData.statusCode) &&
        ![
        	ProjectStatus.Incomplete.value,
        	ProjectStatus.ErrorInViite.value,
        	ProjectStatus.Unknown.value
        ].includes(projectData.statusCode)
		);
	};

	const isProjectFormIncomplete = function () {
		const nameValue = $('#nimi').val() || '';
		const dateValue = $('#projectStartDate').val() || '';
		const hasName = nameValue.trim() !== '';
		const hasDate = dateValue.trim() !== '';
		const dateRegex = /^\d{1,2}\.\d{1,2}\.\d{4}$/;
		const isDateValid = !hasDate || dateRegex.test(dateValue);
		return !hasName || !hasDate || !isDateValid;
	};

	const updateSaveButtonState = function (projectData) {
		const shouldDisable = isPublishedProject(projectData) || isProjectFormIncomplete() || !projectHasUnsavedChanges;
		$('#saveProject').prop('disabled', shouldDisable);
	};
    
	const markAsChanged = function() {
		projectHasUnsavedChanges = true;
	};
    
	const markAsSaved = function() {
		projectHasUnsavedChanges = false;
	};

	const getDateValidationMessage = function(dateValue) {
		const validationUtils = new ValidationUtils();
		return validationUtils.checkDateNotification(dateValue || '');
	};

	const getBackendErrorMessage = function(result, fallback) {
		if (!result) return fallback;
		if (typeof result === 'string') return result;
		if (result.errorMessage) return result.errorMessage;
		return fallback;
	};

	// Handles clicks on the 'generalNext'/'saveProject' action button (bound via button()'s onClick).
	const handleActionButtonClick = function (projectData) {

		const ProjectStatus = ViiteEnumerations.ProjectStatus;
		const isProjectPublished = Boolean(
			projectData &&
        !_.isUndefined(projectData.statusCode) &&
        ![
        	ProjectStatus.Incomplete.value,
        	ProjectStatus.ErrorInViite.value,
        	ProjectStatus.Unknown.value
        ].includes(projectData.statusCode)
		);

    fetchProjectLinks();

		// Prevent saving if project is published, but let them continue to action menu so they can inspect change table
		if (isProjectPublished) {
			selectLayer('roadAddressProject', true, false);
			if (callbacks.continueToActions) {
				callbacks.continueToActions({ project: projectData });
			}

			return;
		}

		projectData.name = $('#nimi').val();
		projectData.startDate = $('#projectStartDate').val();
		projectData.additionalInfo = $('#lisatiedot').val();

		// Validate required fields
		if (!projectData.name || !projectData.startDate) {
			new ConfirmPopup('Nimi ja alkupäivämäärä ovat pakollisia tietoja.', {
				type: 'alert',
				okButtonLbl: 'OK'
			});
			return;
		}

		const dateValidationMessage = getDateValidationMessage(projectData.startDate);
		if (dateValidationMessage) {
			showToast(dateValidationMessage, { type: 'warning' });
			return;
		}

		Spinner.show();

		const formData = [
			{ value: projectData.name },
			{ value: projectData.startDate },
			{ value: projectData.additionalInfo }
		];

		const onProjectSaved = function(result) {
			Spinner.hide();

			if (result && result.success) {
				markAsSaved();

				const currentProjectState = getCurrentProject();
				const savedProject = result.project || (currentProjectState && currentProjectState.project) || projectData;

				projectData.id = savedProject.id || projectData.id;
				projectData.name = savedProject.name || projectData.name;
				projectData.startDate = savedProject.startDate || projectData.startDate;
				projectData.additionalInfo = savedProject.additionalInfo || projectData.additionalInfo;

				if (savedProject) {
					openRoadAddressProject(savedProject);
				}

        // TODO: Find better way to refresh map after project save. Using timeout as workaround
        window.setTimeout(function () {
          refreshRoadLayer();
        }, 1000);

				// For 'Jatka toimenpiteisiin' button, always continue to action menu
				if (callbacks.continueToActions) {
					callbacks.continueToActions({ project: savedProject });
				}
			} else {
				new ConfirmPopup(getBackendErrorMessage(result, 'Projektin tallennus epäonnistui.'), {
					type: 'alert',
					okButtonLbl: 'OK'
				});
			}
		};

		if (!projectData.id || projectData.id === 0) {
			// Create new project
			createProject(formData, map ? map.getView().getResolution() : null, {
				onProjectSaved,
				onProjectValidationFailed: projectValidationFailedHandler,
				onProjectFailed: projectFailedHandler
			});
		} else {
			// Save existing project
			saveProject(formData, map ? map.getView().getResolution() : null, {
				onProjectSaved,
				onProjectValidationFailed: projectValidationFailedHandler,
				onProjectFailed: projectFailedHandler
			});
		}
	};

	const bindEvents = function (project) {
		const projectData = project || { name: '', startDate: '', additionalInfo: '', id: null };
		formProject = projectData;
		markAsSaved();
		// Disable form inputs if project is not editable (status codes other than 0 or 1)
		const isNewProject = projectData.name === '';
		if (!isNewProject && !isProjectEditable(projectData)) {
			const rootElement = $('#menu-container');
			_.defer(() => {
				rootElement.find('#roadAddressProject input, #roadAddressProject textarea').prop('disabled', true);
				rootElement.find('.reservation-container input, .reservation-container button').prop('disabled', true);
				rootElement.find('#saveProject').prop('disabled', true);
			});
		}
      
		// Clean up old listeners before binding new ones (disposable pattern)
		if (startDatePicker) {
			startDatePicker.addToElement($('#projectStartDate'));
			startDatePicker.getElement().off('.projectDate').on('input.projectDate change.projectDate', function() {
				updateContinueButtonState(projectData);
				updateReserveButtonState();
				markAsChanged();
				updateSaveButtonState(projectData);
			});
		}
      
		// Unbind form inputs before rebinding (prevents duplicate handlers on re-render)
		$('#nimi').off('input change').on('input change', () => {
			updateContinueButtonState(projectData);
			markAsChanged();
			updateSaveButtonState(projectData);
		});
      
		$('#lisatiedot').off('input change').on('input change', () => {
			markAsChanged();
			updateSaveButtonState(projectData);
		});
      
		$('#tie, #aosa, #losa').off('input change').on('input change', () => updateReserveButtonState());
      
		updateContinueButtonState(projectData);
		updateReserveButtonState();
		updateSaveButtonState(projectData);

		projectValidationFailedHandler = function(errorMessage) {
			Spinner.hide();
			console.error(errorMessage);
			new ConfirmPopup(errorMessage || 'Projektin tallennus epäonnistui.', {
				type: 'alert',
				okButtonLbl: 'OK'
			});
		};

		projectFailedHandler = function(error) {
			Spinner.hide();
			new ConfirmPopup(getBackendErrorMessage(error, 'Projektin tallennus epäonnistui.'), {
				type: 'alert',
				okButtonLbl: 'OK'
			});
		};

		bindDeleteRoadPartHandlers(projectData);

		$('#deleteProjectSpan').off('click').on('click', function() {
			new ConfirmPopup('Haluatko varmasti poistaa tämän projektin?', {
				successCallback: function () {
					deleteProject(projectData.id);
					// Reset layer to default after project deletion
					selectLayer('linkProperty', true, false);
					callbacks.closeProjectMenu();
				}
			});
		});
	};

	const reserveRoadForProject = function (currentProject) {
		const roadNumber = $('#tie').val() || '';
		const startPart = $('#aosa').val() || '';
		const endPart = $('#losa').val() || '';
		const projectDate = $('#projectStartDate').val() || '';
		const projectId = (currentProject && currentProject.id) ? currentProject.id : 0;

		checkIfReserved({
			projectId,
			projectDate,
			roadNumber,
			startPart,
			endPart
		}, {
			onProjectValidationSucceed: function () {
				$('#tie, #aosa, #losa').val('');
				$('#reservedRoads').html(roadPartList(getReservedParts(), 'reserved'));
				if ($('#newReservedRoads').length) {
					$('#newReservedRoads').html(roadPartList(getFormedParts(), 'formed'));
				}
				updateReserveButtonState();
				markAsChanged();
				updateSaveButtonState(currentProject);
			},
			onProjectValidationFailed: function (error) {
				projectValidationFailedHandler(error);
			}
		});
	};

	const bindDeleteRoadPartHandlers = function (currentProject) {

		const canDeleteRoadParts = function () {
			const ProjectStatus = ViiteEnumerations.ProjectStatus;
			const editableStatus = [ProjectStatus.ErrorInViite.value, ProjectStatus.Incomplete.value, ProjectStatus.Unknown.value];
			return !currentProject.id || editableStatus.includes(currentProject.statusCode);
		};

		const removeRenumberedPart = function (roadNumber, roadPartNumber) {
			setFormedParts(_.filter(getFormedParts(), function (part) {
				let reNumberedPart = false;
				if (part.roadAddresses) {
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

		const removeFormedPart = function (roadNumber, roadPartNumber) {
			markAsChanged();
        
			// Recursively remove formed parts tied to this road part
			_.each(getRoadAddressesFromFormedRoadPart(roadNumber.toString(), roadPartNumber.toString()), function (roadAddresses) {
				_.each(roadAddresses, function (ra) {
					removeFormedPart(ra.roadAddressNumber, ra.roadAddressPartNumber);
				});
			});
        
			setFormedParts(_.filter(getFormedParts(), function (part) {
				return part.roadNumber.toString() !== roadNumber.toString() || part.roadPartNumber.toString() !== roadPartNumber.toString();
			}));
        
			refreshRoadPartsDisplay();
			updateSaveButtonState(currentProject);
		};

		const removeReservedPart = function (roadNumber, roadPartNumber) {
			markAsChanged();
        
			setReservedParts(_.filter(getReservedParts(), function (part) {
				return part.roadNumber.toString() !== roadNumber.toString() || part.roadPartNumber.toString() !== roadPartNumber.toString();
			}));
        
			removeRenumberedPart(roadNumber, roadPartNumber);
			refreshRoadPartsDisplay();
			updateSaveButtonState(currentProject);
		};

		$('.form-result').off('click', '.btn-delete').on('click', '.btn-delete', function () {
			const roadNumber = $(this).attr('data-roadnumber') || $(this).data('roadnumber');
			const roadPartNumber = $(this).attr('data-roadpartnumber') || $(this).data('roadpartnumber');
			const isReserved = $(this).hasClass('reservedList');

			if (canDeleteRoadParts()) {
				const partsList = isReserved ? getReservedParts() : getFormedParts();
          
				// Verify if the part exists in the collection to determine if confirmation is needed
				const partExists = partsList.some(p => p.roadNumber.toString() === roadNumber.toString() && p.roadPartNumber.toString() === roadPartNumber.toString());

				const executeDeletion = function() {
					if (isReserved) {
						removeReservedPart(roadNumber, roadPartNumber);
						removeFormedPart(roadNumber, roadPartNumber);
					} else {
						removeFormedPart(roadNumber, roadPartNumber);
					}
            
					_.defer(function () {
						$('#generalNext').prop('disabled', false);
						$('#saveProject:disabled').prop('disabled', false);
						markAsChanged();
					});
				};

				if (currentProject && partExists) {
					new ConfirmPopup('Haluatko varmasti poistaa tieosan varauksen ja \r\nsiihen mahdollisesti tehdyt tieosoitemuutokset?', {
						successCallback: executeDeletion
					});
				} else {
					executeDeletion();
				}
			}
		});
	};

	const refreshRoadPartsDisplay = function () {
		$('#reservedRoads').html(roadPartList(getReservedParts(), 'reserved'));
		if ($('#newReservedRoads').length) {
			$('#newReservedRoads').html(roadPartList(getFormedParts(), 'formed'));
		}
	};

	return {
		renderForm,
		renderFooter,
		bindEvents,
		requestClose: exitToMainMenu,
		roadPartList,
		getDatePicker: () => startDatePicker,
		markAsChanged,
		markAsSaved
	};
}
