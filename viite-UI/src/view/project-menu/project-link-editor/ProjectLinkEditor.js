/*
 * ProjectLinkEditor: Form for editing individual road links (change type, address, distance).
 * Manages FormState for change tracking, validation, and unsaved changes.
 * Renders complete form via render() and footer via renderFooter() for MenuContainer integration.
 * Supports disposable lifecycle: rebuilt per show, all listeners bound to fresh DOM.
 *
 */
import { ViiteEnumerations } from '@utils/ViiteEnumerations.js';
import { ConfirmPopup } from '@components/modals/ConfirmPopup.js';
import { dropdown } from '@components/dropdowns/Dropdown.js';
import { numberInput } from '@components/number-input/NumberInput.js';
import { button } from '@components/button/Button.js';
import { getPrefillValuesForLink, getRoadName } from '@utils/BackendUtils.js';
import { getAllProjectLinks,
  getCurrentProject,
  isDirty,
  markEditedBeginDistance,
  markEditedEndDistance,
  setDirty,
  setTmpDirty,
  changeNewProjectLinkDirection,
  revertChangesRoadlink,
  saveProjectLinks,
  getTmpDirty
} from '@model/ProjectCollection.js';
import { clearProjectLinkHighlights, discardProjectLinkChanges, releaseProjectLinkLocksAfterRefresh } from '@view/map/layers/ProjectLinkLayer.js';
import { openProjectActionMenu } from '@view/project-menu/ProjectMenu.js';
import { clearSelection } from '@model/SelectedProjectLink.js';

// ==========================================
// 1. CONSTANTS
// ==========================================
const {
	RoadAddressChangeType,
	AdministrativeClass,
	CalibrationCode,
	ProjectStatus,
	EVKCodes
} = ViiteEnumerations;

const LinkSources = ViiteEnumerations.LinkGeomSource;

const editableStatus = [
    ProjectStatus.Incomplete,
    ProjectStatus.ErrorInViite
].map(status => status.value);

const MENU_SELECTOR = '#menu-container';

// ==========================================
// 2. HTML
// ==========================================
const staticField = (labelText, dataField) => `
	<div class="form-group">
		<p class="form-control-static project-link-static-text">${labelText} : ${dataField}</p>
	</div>`;

const transitionModifiers = (targetStatus, currentStatus) => {
	const mod = _.includes(targetStatus.transitionFrom, currentStatus) ? '' : 'disabled hidden';
	return currentStatus === targetStatus.value ? `${mod} selected` : mod;
};

const defineOptionModifiers = (option, selection) => {
	const roadAddressChangeType = selection[0].status;
	const targetRoadAddressChangeType = _.find(RoadAddressChangeType, ls => ls.description === option || (option === '' && ls.value === 99));
	return transitionModifiers(targetRoadAddressChangeType, roadAddressChangeType);
};

const renderErrorMessage = (errorMessage) => {
	if (!errorMessage) return '';
	return `<label class="project-link-error-message">VIRHE: ${errorMessage}</label>`;
};

const renderLinkId = (selected) => {
	if (selected.length !== 1) return '';
	return staticField('Linkin ID', selected[0].linkId);
};

const renderLinkLength = (selected) => {
	if (selected.length === 1) {
		const length = Math.round(selected[0].endMValue - selected[0].startMValue);
		return staticField('Geometrioiden yhteenlaskettu pituus', length);
	}
	const combinedLength = selected.reduce((sum, link) => sum + Math.round(link.endMValue - link.startMValue), 0);
	return `
		<div class="form-group-metadata">
			<p class="form-control-static project-link-static-text">
				Geometrioiden yhteenlaskettu pituus: ${combinedLength}
			</p>
		</div>`;
};

const renderStaticInformation = (project, selected) => {
	const roadLinkSources = _.chain(selected)
		.map(s => s.roadLinkSource)
		.uniq()
		.map(a => {
			const linkGeom = _.find(LinkSources, source => source.value === parseInt(a));
			return linkGeom === undefined ? LinkSources.Unknown.descriptionFI : linkGeom.descriptionFI;
		})
		.uniq()
		.join(', ')
		.value();

	return `
		${staticField('Lisätty järjestelmään', `${project.createdBy} ${project.startDate}`)}
		${staticField('Muokattu viimeksi', `${project.modifiedBy} ${project.dateModified}`)}
		${staticField('Geometrian lähde', roadLinkSources)}
		${renderLinkId(selected)}
		${renderLinkLength(selected)}`;
};

const renderSelectedData = (selected) => {
	if (!selected[0]) return '';

	const link = selected[0];
	const startM = Math.min(...selected.map(l => l.addrMRange.start));
	const endM = Math.max(...selected.map(l => l.addrMRange.end));

	return `
		<div class="project-edit-selections">
			<div class="project-edit">
				<span>Toimenpiteet,</span>
				TIE <span class="project-edit">${link.roadNumber}</span>
				OSA <span class="project-edit">${link.roadPartNumber}</span>
				AJR <span class="project-edit">${link.trackCode}</span>
				M: <span class="project-edit">${startM} - ${endM}</span>
				${selected.length > 1 ? `(${selected.length} linkkiä)` : ''}
			</div>
		</div>`;
};

const renderChangeTypeSelect = (selected, project) => {
	const changeTypes = [
		RoadAddressChangeType.Unchanged,
		RoadAddressChangeType.Transfer,
		RoadAddressChangeType.New,
		RoadAddressChangeType.Terminated,
		RoadAddressChangeType.Numbering,
		RoadAddressChangeType.Revert
	];

	const options = [
		{ value: '', text: 'Valitse', selected: true },
		...changeTypes.map(type => {
			const modifiers = defineOptionModifiers(type.description, selected);
			return {
				value: type.description,
				text: type.displayText,
				id: `drop_0_${type.description}`,
				disabled: modifiers.includes('disabled'),
				selected: false
			};
		})
	];

	const projectEditable = project && editableStatus.includes(project.statusCode);
	return dropdown({
		id: 'dropDown_0',
		options: options,
		className: 'project-link-change-type-dropdown',
		disabled: !projectEditable
	});
};

const addRoadNameField = (name, isBlocked, maxLength) => {
	const nameToDisplay = (!name || name === 'null') ? '' : name;
	const disabled = nameToDisplay !== '' && isBlocked;
	const lengthLimit = maxLength ? `maxlength="${maxLength}"` : '';
	return `
		<input type="text" class="form-control administrativeClassAndRoadName project-link-road-name" id="roadName" value="${nameToDisplay}" ${disabled ? 'disabled' : ''} ${lengthLimit}/>`;
};

const addTrackCodeDropdown = (trackDefaultValue) => {
	const options = [
		{ value: '', text: '-', disabled: true },
		{ value: '0', text: '0' },
		{ value: '1', text: '1' },
		{ value: '2', text: '2' }
	];
	const value = options.some(option => option.value === String(trackDefaultValue)) ? trackDefaultValue : '';

	return dropdown({
		id: 'trackCodeDropdown',
		className: 'form-select-small-control',
		defaultValue: value,
		options: options
	});
};

const addElinvoimakeskusDropdown = (selectedValue, isDisabled) => {
	// Build dropdown options from EVK enum values, skipping code 0 (unknown) and ordering by numeric code
	const evkOptions = Object.entries(EVKCodes)
		.filter(([, val]) => val.value !== 0)
		.sort((a, b) => a[1].value - b[1].value)
		.map(([, val]) => ({
			value: val.value,
			text: `${val.value} ${val.name}`
		}));

	const defaultOption = selectedValue === 0
		? { value: '0', text: '0 Tuntematon elinvoimakeskus' }
		: { value: '', text: 'Valitse elinvoimakeskus', disabled: true };
	const defaultValue = selectedValue === 0 || evkOptions.some(option => String(option.value) === String(selectedValue))
		? selectedValue
		: '';

	return dropdown({
		id: 'elinvoimakeskus',
		className: 'form-select-control',
		defaultValue: defaultValue,
		disabled: isDisabled,
		options: [defaultOption, ...evkOptions]
	});
};

const addDiscontinuityDropdown = () => dropdown({
	id: 'discontinuityDropdown',
	className: 'form-select-control',
	defaultValue: '',
	options: [
		{ value: '', text: '5 Jatkuva', disabled: true, hidden: true },
		{ value: '1', text: '1 Tien loppu' },
		{ value: '2', text: '2 Epäjatkuva' },
		{ value: '3', text: '3 Elinvoimakeskuksen raja' },
		{ value: '4', text: '4 Lievä epäjatkuvuus' },
		{ value: '5', text: '5 Jatkuva' }
	]
});

const administrativeClassDropdown = (defaultValue) => dropdown({
	id: 'administrativeClassDropdown',
	className: 'form-control administrativeClassAndRoadName',
	defaultValue: defaultValue,
	options: [
		{ value: '1', text: '1 Valtio' },
		{ value: '2', text: '2 Kunta' },
		{ value: '3', text: '3 Yksityinen' }
	]
});

const renderDistanceValue = () => `
	<div id="distanceValue" hidden>
		<div class="form-group distance-header">
			<img src="images/calibration-point.svg" class="calibration-point"/>
			<label>ETÄISYYSLUKEMA VALINNAN</label>
		</div>
		<div class="distance-inputs">
			<label>ALUSSA</label>
			${numberInput('beginDistance', 5, false, '--')}
			<label>LOPUSSA</label>
			${numberInput('endDistance', 5, false, '--')}
		</div>
	</div>`;

const renderNewRoadAddressForm = (selected) => {
	const roadNumber = selected[0].roadNumber;
	const track = selected[0].trackCode;
	const roadName = selected[0].roadName;

	const link = selected[0];

	const administrativeClass = link.administrativeClassId ? link.administrativeClassId : AdministrativeClass.Empty.value;
	const trackCodeDropdown = selected.every(selectedLink => selectedLink.id !== -1) ? track : '';
	const existingTie = link.roadNumber || roadNumber || '';
	const existingOsa = link.roadPartNumber || '';

	return `
		<div class="form-group new-road-address" hidden>
			<div><label class="section-header">TIEOSOITTEEN TIEDOT</label></div>
			<div class="road-address-fields-wrapper">
				<div class="road-address-fields">
					<div class="road-address-field field-tie">
						<label>TIE</label>
						${numberInput('tie', 5, false, existingTie)}
					</div>
					<div class="road-address-field field-osa">
						<label>OSA</label>
						${numberInput('osa', 5, false, existingOsa)}
					</div>
					<div class="road-address-field field-ajr">
						<label>AJR</label>
						${addTrackCodeDropdown(trackCodeDropdown)}
					</div>
					<div class="road-address-field field-evk">
						<label>ELINVOIMAKESKUS</label>
						${addElinvoimakeskusDropdown(link.evkCode, false)}
					</div>
					<div class="road-address-field field-jatkuu">
						<label>JATKUU</label>
						${addDiscontinuityDropdown()}
					</div>
				</div>
			</div>
			<div class="road-address-horizontal-sections">
				<div class="road-address-section">
					<label class="control-label-wide">HALL. LUOKKA</label>
					${administrativeClassDropdown(administrativeClass)}
				</div>
				<div class="road-address-section">
					<label class="control-label-wide">NIMI</label>
					${addRoadNameField(roadName, selected[0].roadNameBlocked, 50)}
				</div>
			</div>
			${renderDistanceValue()}
		</div>`;
};

const renderChangeDirection = (project) => {
	if (!editableStatus.includes(project.statusCode)) return '';

	return `
		<div hidden class="form-group changeDirectionDiv change-direction-container">
			${button({ id: 'changeDirectionButton', label: 'Käännä tieosan kasvusuunta', className: 'form-group changeDirection btn-primary', onClick: () => {} })}
		</div>`;
};

const renderActionSelectedField = () => `
	<div class="form-group action-selected-field" hidden="true">
		<div class="project-link-static-text">Tarkista tekemäsi muutokset.<br>Jos muutokset ok, tallenna.</div>
	</div>`;

const renderEditor = (project, selected, errorMessage) => `
	<div class="edit-control-group project-choice-group">
		${renderErrorMessage(errorMessage)}
		${renderStaticInformation(project, selected)}

		<div class="form-group editable form-editable-roadAddressProject">
			<form id="roadAddressProjectForm" class="input-unit-combination form-group form-horizontal roadAddressProject">
				${renderSelectedData(selected)}
				${renderChangeTypeSelect(selected, project)}
				${renderNewRoadAddressForm(selected)}
			</form>

			${renderChangeDirection(project)}
			${renderActionSelectedField()}
		</div>
	</div>`;



const validate = (selectedLinks, statusDropdownValue, capturedFormData) => {
  const changeType = _.find(RoadAddressChangeType, obj => obj.description === statusDropdownValue);
  if (!changeType) return true;

  if (
    changeType.value === RoadAddressChangeType.Unchanged.value ||
      changeType.value === RoadAddressChangeType.Numbering.value
  ) {
    const isUnchanged = changeType.value === RoadAddressChangeType.Unchanged.value;

    const currentRoadNumber     = Number(capturedFormData['#tie']);
    const currentRoadPartNumber = Number(capturedFormData['#osa']);
    const currentTrackCode      = Number(capturedFormData['#trackCodeDropdown']);

    const projectId = getCurrentProject().project.id;
    const storedOriginalLinks = getStoredOriginalLinks(projectId);

    const storedOriginals = selectedLinks.map((link) => {
      const stored = storedOriginalLinks[link.linkId];
      return stored || {
        roadNumber: link.roadNumber,
        roadPartNumber: link.roadPartNumber,
        trackCode: link.trackCode
      };
    });

    const expectedRoadNumbers     = _.chain(storedOriginals).map(o => Number(o.roadNumber)).uniq().value();
    const expectedRoadPartNumbers = _.chain(storedOriginals).map(o => Number(o.roadPartNumber)).uniq().value();
    const expectedTrackCodes      = _.chain(storedOriginals).map(o => Number(o.trackCode)).uniq().value();

    const roadNumberMismatch     = isUnchanged && !expectedRoadNumbers.includes(currentRoadNumber);
    const roadPartNumberMismatch = isUnchanged && !expectedRoadPartNumbers.includes(currentRoadPartNumber);
    const trackCodeMismatch      = !expectedTrackCodes.includes(currentTrackCode);

    if (roadNumberMismatch || roadPartNumberMismatch || trackCodeMismatch) {
      const formatExpected = (values) => (values.length === 1 ? values[0] : values.join(' / '));

      const changes = [
        roadNumberMismatch     && `Muuta tie ${currentRoadNumber} -> ${formatExpected(expectedRoadNumbers)}`,
        roadPartNumberMismatch && `Muuta osa ${currentRoadPartNumber} -> ${formatExpected(expectedRoadPartNumbers)}`,
        trackCodeMismatch      && `Muuta ajr ${currentTrackCode} -> ${formatExpected(expectedTrackCodes)}`
      ].filter(Boolean);

      new ConfirmPopup(
        `${
          isUnchanged
            ? 'Ennallaan-toimenpiteellä tie, osa ja ajr eivät saa muuttua.'
            : 'Numerointi-toimenpiteellä ajr ei saa muuttua.'
        }<br>${changes.join('<br>')}`,
        { type: 'alert' }
      );
      return false;
    }
  }
  return true;
};

	const validateAndSave = (selectedLinks, formState, capturedStatusValue = null, preBuiltFormData = null) => {
		const statusDropdownValue = capturedStatusValue !== null ? capturedStatusValue : $('#dropDown_0').val();
		const changeType = _.find(RoadAddressChangeType, obj => obj.description === statusDropdownValue);
		if (!changeType) {
			console.error('validateAndSave: unknown changeType for dropdown value', statusDropdownValue);
			new ConfirmPopup('Valitse toimenpide ennen tallentamista.', { type: 'alert' });
			return null;
		}
		// Use pre-captured form data when provided (caller already destroyed the DOM),
		// otherwise capture from live DOM now.
		const capturedFormData = preBuiltFormData || (() => {
			const form = $('#roadAddressProjectForm');
			return {
				'#tie':                         form.find('#tie').val(),
				'#osa':                         form.find('#osa').val(),
				'#trackCodeDropdown':           form.find('#trackCodeDropdown').val(),
				'#discontinuityDropdown':       form.find('#discontinuityDropdown').val(),
				'#elinvoimakeskus':             form.find('#elinvoimakeskus').val(),
				'#administrativeClassDropdown': form.find('#administrativeClassDropdown').val(),
				'#roadName':                    form.find('#roadName').val(),
				'#addrStart':                   form.find('#addrStart').val(),
				'#addrEnd':                     form.find('#addrEnd').val(),
				'#origAddrStart':               form.find('#origAddrStart').val(),
				'#origAddrEnd':                 form.find('#origAddrEnd').val(),
				'#startCPDropdown':             form.find('#startCPDropdown').val(),
				'#endCPDropdown':               form.find('#endCPDropdown').val(),
				'#sideCodeDropdown':            form.find('#sideCodeDropdown').val(),
				endDistance:                    form.find('#endDistance').val(),
				newRoadwayNumber:               form.find('#newRoadwayNumber').prop('checked') || null
			};
		})();

		const tmpDirty = getTmpDirty();

		if (!validate(selectedLinks, statusDropdownValue, capturedFormData)) return null;

		if (changeType.value === RoadAddressChangeType.Revert.value) {
			return revertChangesRoadlink(selectedLinks);
		} else {
			const linksToSave = tmpDirty.length > 0 ? tmpDirty : selectedLinks;
      const endDistanceValue = capturedFormData.endDistance !== undefined ? capturedFormData.endDistance : $('#endDistance').val();
      const isEndDistanceModified = formState.isEndDistanceModified(endDistanceValue);
              
			return saveProjectLinks(linksToSave, changeType.value, isEndDistanceModified, capturedFormData);
		}

	};


const saveProjectLinkChanges = (selectedLinks, formState) => {
  const statusDropdownValue = $('#dropDown_0').val();
  const form = $('#roadAddressProjectForm');
  const formData = {
    '#tie':                         form.find('#tie').val(),
    '#osa':                         form.find('#osa').val(),
    '#trackCodeDropdown':           form.find('#trackCodeDropdown').val(),
    '#discontinuityDropdown':       form.find('#discontinuityDropdown').val(),
    '#elinvoimakeskus':             form.find('#elinvoimakeskus').val(),
    '#administrativeClassDropdown': form.find('#administrativeClassDropdown').val(),
    '#roadName':                    form.find('#roadName').val(),
    '#addrStart':                   form.find('#addrStart').val(),
    '#addrEnd':                     form.find('#addrEnd').val(),
    '#origAddrStart':               form.find('#origAddrStart').val(),
    '#origAddrEnd':                 form.find('#origAddrEnd').val(),
    '#startCPDropdown':             form.find('#startCPDropdown').val(),
    '#endCPDropdown':               form.find('#endCPDropdown').val(),
    '#sideCodeDropdown':            form.find('#sideCodeDropdown').val(),
    endDistance:                    form.find('#endDistance').val(),
    newRoadwayNumber:               form.find('#newRoadwayNumber').prop('checked') || null
  };

  return validateAndSave(selectedLinks, formState, statusDropdownValue, formData);
};

const cancelProjectLinkChanges = () => {
  discardProjectLinkChanges();
};

const showProjectLinkSaveError = function (message, details = null) {
  console.error('Project link save failed', details || message);
  new ConfirmPopup(message || 'Linkin tallentaminen epäonnistui.', {
    type: 'alert',
    okButtonLbl: 'OK'
  });
};

const renderEditorFooter = (onSave) => {
	const hasChanges = isDirty();
	return `
		<div class="footer-project-link-edit" id="actionButtons">
			<div>
				${button({ id: 'saveButton', label: 'Tallenna', className: 'btn-primary update btn-save action-button', disabled: hasChanges, onClick: onSave })}
				${button({ id: 'cancelButton', label: 'Peruuta', className: 'cancelLink btn-cancel', onClick: cancelProjectLinkChanges })}
			</div>
		</div>`;
};

// ==========================================
// 3. FORM LOGIC (DOM reads/updates)
// ==========================================
const checkInputs = (project) => {
	const saveButton = $(MENU_SELECTOR).find('#saveButton');

	// Disable save button if project status is not editable
	if (!editableStatus.includes(project.statusCode)) {
		saveButton.prop('disabled', true);
		return;
	}

	const tieValue = _.trim($('#tie').val() || '');
	const osaValue = _.trim($('#osa').val() || '');
	const trackValue = _.trim($('#trackCodeDropdown').val());
	const roadNameValue = _.trim($('#roadName').val() || '');

	// Road numbers above 69999 (käpyväylä) don't require a road name.
	const roadNameRequired = Number(tieValue) <= 69999;

	const validation = {
		tieValue,
		osaValue,
		trackValue,
		roadNameValue,
		roadNameRequired,
		checks: {
			tieFilled: tieValue !== '',
			osaFilled: osaValue !== '',
			trackFilled: trackValue !== '',
			trackNot99: trackValue !== '99',
			roadNameValid: !roadNameRequired || roadNameValue !== ''
		}
	};

	const isFormValid = Object.values(validation.checks)
		.slice(0, 5)
		.every(Boolean);

	saveButton.prop('disabled', !isFormValid);
};

const changeDropDownValue = (statusCode, selectedLinks) => {
	if (statusCode === RoadAddressChangeType.Undefined.value) {
		// Link has no road address: can only become "New"
		$('#dropDown_0').val(RoadAddressChangeType.New.description);
	} else if (statusCode !== RoadAddressChangeType.NotHandled.value) {
		// Link has already been processed: restore its action type
		const matchingType = _.find(RoadAddressChangeType, t => t.value === statusCode);
		if (matchingType) {
			$('#dropDown_0').val(matchingType.description);
		}
	}
	// NotHandled (0): reserved but unprocessed — leave at "Valitse" placeholder.

	if (selectedLinks && selectedLinks.length > 0) {
		$('#discontinuityDropdown').val(selectedLinks[selectedLinks.length - 1].discontinuity);
	}
};

const fillDistanceValues = (selectedLinks, formState) => {
	const beginDistance = $('#beginDistance');
	const endDistance = $('#endDistance');

	// Always reset first so stale values from the previous link never bleed through
	beginDistance.val('--');
	endDistance.val('--');
	formState.setEndDistanceOriginal('--');

	if (selectedLinks.length === 1 && selectedLinks[0].calibrationCode === CalibrationCode.AtBoth.value) {
		beginDistance.val(selectedLinks[0].addrMRange.start);
		endDistance.val(selectedLinks[0].addrMRange.end);
		formState.setEndDistanceOriginal(selectedLinks[0].addrMRange.end);
		return;
	}

	const orderedByStartM = _.sortBy(selectedLinks, l => l.addrMRange.start);
	if (orderedByStartM[0].calibrationCode === CalibrationCode.AtBeginning.value) {
		beginDistance.val(orderedByStartM[0].addrMRange.start);
	}

	const lastLink = orderedByStartM[orderedByStartM.length - 1];
	if (lastLink.calibrationCode === CalibrationCode.AtEnd.value) {
		endDistance.val(lastLink.addrMRange.end);
		formState.setEndDistanceOriginal(lastLink.addrMRange.end);
	}
};

const updateForm = (selected) => {
	if (!selected || !selected[0]) return;
	changeDropDownValue(selected[0].status, selected);
	const projectLinkMaxByEndAddressM = _.maxBy(selected, link => link.addrMRange.end);
	if (projectLinkMaxByEndAddressM) {
		const selectedDiscontinuity = projectLinkMaxByEndAddressM.addrMRange.end === 0
			? _.minBy(selected, pl => pl.discontinuity).discontinuity
			: projectLinkMaxByEndAddressM.discontinuity;

		$('#discontinuityDropdown').val(selectedDiscontinuity.toString());
	}
};

const applyFormControls = (changeType, selectedLinks, formState, options = {}) => {
	const { markDirty = true } = options;
	const rootElement = $(MENU_SELECTOR);

	const formControls = {
		tie: $('#tie'),
		osa: $('#osa'),
		trackCode: $('#trackCodeDropdown'),
		discontinuity: $('#discontinuityDropdown'),
		adminClass: $('#administrativeClassDropdown')
	};

	const uiElements = {
		newRoadAddress: rootElement.find('.new-road-address'),
		changeDirection: rootElement.find('.changeDirectionDiv'),
		distanceValue: rootElement.find('#distanceValue'),
		updateButton: rootElement.find('#saveButton')
	};

	const enableFields = (enabled) => {
		Object.values(formControls).forEach(control => control.prop('disabled', !enabled));
	};

	const mapLinkData = (link, status) => ({
		id: link.id,
		linkId: link.linkId,
		status: status,
		roadLinkSource: link.roadLinkSource,
		points: link.points,
		linearLocationId: link.linearLocationId
	});

	const setDirtyLinks = (status) => {
		if (markDirty) {
			setDirty(selectedLinks.map(link => mapLinkData(link, status)));
		}
	};

	switch (changeType) {
	case RoadAddressChangeType.Terminated.description:
		enableFields(false);
		uiElements.newRoadAddress.prop('hidden', true);
		uiElements.changeDirection.prop('hidden', true);
		uiElements.distanceValue.prop('hidden', true);
		setDirtyLinks(RoadAddressChangeType.Terminated.value);
		break;

	case RoadAddressChangeType.New.description:
		enableFields(true);
		uiElements.newRoadAddress.prop('hidden', false);
		setDirtyLinks(RoadAddressChangeType.New.value);
		if (selectedLinks[0].id !== -1) {
			fillDistanceValues(selectedLinks, formState);
			uiElements.changeDirection.prop('hidden', false);
		} else {
			// Brand-new link: ensure fields show '--' (no stale values from previous selection)
			$('#beginDistance').val('--');
			$('#endDistance').val('--');
			formState.setEndDistanceOriginal('--');
		}
		uiElements.distanceValue.prop('hidden', false);
		break;

	case RoadAddressChangeType.Unchanged.description:
		formControls.tie.prop('disabled', true);
		formControls.osa.prop('disabled', true);
		formControls.trackCode.prop('disabled', true);
		formControls.discontinuity.prop('disabled', false);
		formControls.adminClass.prop('disabled', false);

		uiElements.newRoadAddress.prop('hidden', false);
		uiElements.changeDirection.prop('hidden', true);
		uiElements.distanceValue.prop('hidden', true);

		setDirtyLinks(RoadAddressChangeType.Unchanged.value);
		break;

	case RoadAddressChangeType.Transfer.description:
		enableFields(true);
		uiElements.newRoadAddress.prop('hidden', false);
		uiElements.distanceValue.prop('hidden', true);
		setDirtyLinks(RoadAddressChangeType.Transfer.value);
		break;

	case RoadAddressChangeType.Numbering.description: {
		new ConfirmPopup('Numerointi koskee kokonaista tieosaa. Valintaasi on tarvittaessa laajennettu koko tieosale.', { type: 'alert' });

		formControls.tie.prop('disabled', false);
		formControls.osa.prop('disabled', false);
		formControls.trackCode.prop('disabled', true);
		formControls.discontinuity.prop('disabled', false);
		formControls.adminClass.prop('disabled', true);
		uiElements.distanceValue.prop('hidden', true);

		setDirtyLinks(RoadAddressChangeType.Numbering.value);
		uiElements.newRoadAddress.prop('hidden', false);
		uiElements.updateButton.prop('disabled', false);
		break;
	}

	case RoadAddressChangeType.Revert.description:
		uiElements.newRoadAddress.prop('hidden', true);
		uiElements.changeDirection.prop('hidden', true);
		uiElements.distanceValue.prop('hidden', true);
		uiElements.updateButton.prop('disabled', false);
		break;

	default:
		uiElements.newRoadAddress.prop('hidden', true);
		uiElements.changeDirection.prop('hidden', true);
		uiElements.distanceValue.prop('hidden', true);
		break;
	}

};

// ==========================================
// 4. FORM STATE
// ==========================================
const createFormState = () => ({
	editedNameByUser: false,
	endDistanceOriginalValue: '--',
	hasUnsavedChanges: false,
	currentChangeType: null,

	setUnsavedChanges(status) {
		this.hasUnsavedChanges = status;
	},

	setChangeType(type) {
		this.currentChangeType = type;
	},

	setNameEdited(status) {
		this.editedNameByUser = status;
	},

	setEndDistanceOriginal(value) {
		this.endDistanceOriginalValue = value;
	},

	isEndDistanceModified(currentValue) {
		const changedValue = Number(currentValue);
		if (isNaN(changedValue)) return false;
		const originalValue = Number(this.endDistanceOriginalValue);
		if (isNaN(originalValue)) return true;
		return changedValue !== originalValue;
	}
});

// ==========================================
// 5. SESSION STORAGE — ORIGINAL LINK VALUES
// ==========================================
const originalLinksStorageKey = (projectId) => `original_links_${projectId}`;

const getStoredOriginalLinks = (projectId) => {
	const raw = sessionStorage.getItem(originalLinksStorageKey(projectId));
	if (!raw) return {};
	try {
		const parsed = JSON.parse(raw);
		return _.isObject(parsed) ? parsed : {};
	} catch (e) {
		console.error('Failed to parse stored original links from sessionStorage', e);
		return {};
	}
};

const setStoredOriginalLinks = (projectId, linksByLinkId) => {
	sessionStorage.setItem(originalLinksStorageKey(projectId), JSON.stringify(linksByLinkId));
};

// Store the road address fields for newly seen links (first-open-wins).
// Must be called after each link selection so originals are captured before the user edits.
const storeOriginalLinksIfNew = (selected) => {
	if (!_.isArray(selected) || selected.length === 0) return;
	const projectId = getCurrentProject().project.id;
	const stored = getStoredOriginalLinks(projectId);
	let hasChanges = false;
	_.each(selected, (link) => {
		if (!stored[link.linkId]) {
			stored[link.linkId] = {
				roadNumber: link.roadNumber,
				roadPartNumber: link.roadPartNumber,
				trackCode: link.trackCode
			};
			hasChanges = true;
		}
	});
	if (hasChanges) {
		setStoredOriginalLinks(projectId, stored);
	}
};

// ==========================================
// 6. PUBLIC API
// ==========================================
export function ProjectLinkEditor() {
	const FormState = createFormState();
	let activeSelection = [];
	let saveInFlight = false;

	const render = (project, selected, errorMessage) => {
		activeSelection = selected;
		return renderEditor(project, selected, errorMessage);
	};

	const saveChanges = (onSaved = openProjectActionMenu) => {
		if (saveInFlight) return;
		const pendingSave = saveProjectLinkChanges(activeSelection, FormState);
		if (!pendingSave) return;

		saveInFlight = true;
		const saveButton = $('#saveButton');
		const cancelButton = $('#cancelButton');
		const wasSaveDisabled = saveButton.prop('disabled');
		const inputs = $('#roadAddressProjectForm :input, .changeDirection').get()
			.map((element) => ({ element, disabled: element.disabled }));
		inputs.forEach(({ element }) => { element.disabled = true; });
		saveButton.prop('disabled', true);
		cancelButton.prop('disabled', true);

		const restoreButtons = () => {
			saveInFlight = false;
			inputs.forEach(({ element, disabled }) => { element.disabled = disabled; });
			saveButton.prop('disabled', wasSaveDisabled);
			cancelButton.prop('disabled', false);
		};

		pendingSave.then((result) => {
			if (!result || !result.ok) {
				restoreButtons();
				showProjectLinkSaveError(result && result.message, result && result.details);
				return;
			}
			setTmpDirty([]);
			setDirty([]);
			FormState.setUnsavedChanges(false);
			clearSelection();
			clearProjectLinkHighlights();
			releaseProjectLinkLocksAfterRefresh();
			onSaved();
		}, (error) => {
			restoreButtons();
			showProjectLinkSaveError(error && error.message, error);
		});
	};

	const requestClose = (onClose) => {
		if (saveInFlight) {
			new ConfirmPopup('Tallennus on kesken.', { type: 'alert' });
			return;
		}
		if (!FormState.hasUnsavedChanges && !isDirty()) {
			onClose();
			return;
		}
		new ConfirmPopup('Haluatko tallentaa tekemäsi muutokset?', {
			successCallback: () => {
				if ($('#saveButton').prop('disabled')) {
					new ConfirmPopup('Tarkista tiedot ennen tallentamista.', { type: 'alert' });
					return;
				}
				saveChanges(onClose);
			},
			closeCallback: onClose
		});
	};

	const renderFooter = () => renderEditorFooter(() => saveChanges());

	const updateFormControls = (changeType, selectedLinks, options = {}) =>
		applyFormControls(changeType, selectedLinks, FormState, options);

	const getLatestLinkForSelection = (selectedLink) => {
		if (!selectedLink || typeof getAllProjectLinks !== 'function') {
			return selectedLink;
		}

		const allLinks = getAllProjectLinks() || [];
		const latestById = _.find(allLinks, (link) => selectedLink.id > 0 && link.id === selectedLink.id);
		if (latestById) {
			return latestById;
		}

		const latestByLinkId = _.find(allLinks, (link) => selectedLink.linkId && link.linkId === selectedLink.linkId);
		return latestByLinkId || selectedLink;
	};

	const shouldAttemptPrefill = (selectedLink) => {
		const latestLink = getLatestLinkForSelection(selectedLink);

		return latestLink &&
			Number(latestLink.roadNumber) === 0 &&
			Number(latestLink.roadPartNumber) === 0 &&
			Number(latestLink.trackCode) === 99;
	};

	// ------------------------------------------
	// Event listeners
	// ------------------------------------------
	const bindEvents = function (project, selected, editContext = {}) {
		const rootElement = $(MENU_SELECTOR);
		// Remove all delegated listeners from previous bindEvents calls to prevent accumulation.
		// Without this, each re-render adds a new handler closure (with a stale `selected` reference),
		// causing the wrong link's data to be written to dirtyProjectLinks on dropdown change.
		rootElement.off('.projectLinkEditor');
		let isInitializing = true;
		const bindingContext = {
			selectedProjectLinkProperty: editContext.selectedProjectLinkProperty || null,
			onChangeDirectionFailed: editContext.onChangeDirectionFailed || null
		};

		const markSelectedLinksDirty = () => {
			if (_.isArray(selected) && selected.length > 0) {
				setTmpDirty(selected);
			}
		};

		const disableFormInputs = () => {
			if (!project || _.includes(editableStatus, project.statusCode)) {
				return;
			}

			rootElement.find('#roadAddressProjectForm select, #roadAddressProjectForm input').prop('disabled', true);
			rootElement.find('.footer-project-link-edit .update').prop('disabled', true);
			rootElement.find('.changeDirection').prop('disabled', true);
		};

		_.defer(() => {
			$('#beginDistance').on('change.projectLinkEditor', () => {
				markEditedBeginDistance();
			});
			$('#endDistance').on('change.projectLinkEditor', () => {
				markEditedEndDistance();
			});
		});

		rootElement.on('change.projectLinkEditor', '#administrativeClassDropdown, .form-select-control', () => {
			FormState.setUnsavedChanges(true);
			markSelectedLinksDirty();
		});

		rootElement.on('change.projectLinkEditor', '#roadAddressProjectForm #dropDown_0', (e) => {
			if (!isInitializing) {
				FormState.setUnsavedChanges(true);
				markSelectedLinksDirty();
			}
			FormState.setChangeType(e.target.value);
			updateFormControls(e.target.value, selected, { markDirty: !isInitializing });
			checkInputs(project);
		});

		rootElement.on(
    'change.projectLinkEditor',
    '#trackCodeDropdown, #administrativeClassDropdown',
    () => checkInputs(project)
);

		rootElement.on('change.projectLinkEditor', '.form-group', () => {
			rootElement.find('.action-selected-field').prop('hidden', false);
		});

		rootElement.on('input.projectLinkEditor', '.form-control.small-input, .number-input', function (event) {
			const dropdown_0 = $('#dropDown_0');
			const roadNameField = $('#roadName');
			checkInputs(project);
			FormState.setUnsavedChanges(true);
			markSelectedLinksDirty();

			const needsRoadName = ['New', 'Transfer', 'Numbering'].includes(dropdown_0.val());
			if (event.target.id === 'tie' && needsRoadName) {
				rootElement.find('#saveButton').prop('disabled', true);
				const currentProject = getCurrentProject();
				getRoadName($(this).val(), currentProject.project.id, function (data) {
					if (data.roadName) {
						FormState.setNameEdited(false);
						roadNameField.val(data.roadName).change();
						roadNameField.prop('disabled', Boolean(data.isCurrent));
					} else {
						if (roadNameField.prop('disabled') || !FormState.editedNameByUser) {
							$('#roadName').val('').change();
							FormState.setNameEdited(false);
						}
						roadNameField.prop('disabled', false);
					}
					checkInputs(project);
				});
			}
		});

		rootElement.on('keyup.projectLinkEditor input.projectLinkEditor', '#roadName', function () {
			checkInputs(project);
			FormState.setNameEdited($('#roadName').val() !== '');
		});

		rootElement.on('change.projectLinkEditor', '#endDistance', () => {
			FormState.setUnsavedChanges(true);
			markSelectedLinksDirty();
		});

		rootElement.on('click.projectLinkEditor', '.changeDirection', () => {
			if (getCurrentProject) {
				const projectId = getCurrentProject().project.id;
				changeNewProjectLinkDirection(projectId, selected, {
					onChangeProjectDirectionClicked: function () {
						getAllProjectLinks();
					},
					onChangeDirectionFailed: function (error) {
						if (typeof bindingContext.onChangeDirectionFailed === 'function') {
							bindingContext.onChangeDirectionFailed(error);
						}
					}
				});
			}
		});

		rootElement.on('input.projectLinkEditor', '#addrStart, #addrEnd', function () {
			const start = Number(document.getElementById('addrStart').value) || 0;
			const end = Number(document.getElementById('addrEnd').value) || 0;
			document.getElementById('addrLength').textContent = (end - start).toString();
		});

		rootElement.on('input.projectLinkEditor', '#origAddrStart, #origAddrEnd', function () {
			const start = Number(document.getElementById('origAddrStart').value) || 0;
			const end = Number(document.getElementById('origAddrEnd').value) || 0;
			document.getElementById('origAddrLength').textContent = (end - start).toString();
		});

		if (selected && selected[0] && shouldAttemptPrefill(selected[0])) {
			const currentProject = getCurrentProject ? getCurrentProject() : null;
			if (currentProject) {
				const form = rootElement.find('#roadAddressProjectForm')[0];
				getPrefillValuesForLink(selected[0].linkId, currentProject.project.id, function (response) {
					if (rootElement.find('#roadAddressProjectForm')[0] !== form) return;
					if (response.success) {
						$('#tie').val(response.roadNumber);
						$('#osa').val(response.roadPartNumber);
						$('#elinvoimakeskus').val(response.roadMaintainer);

						const roadNameField = $('#roadName');
						if (response.roadName !== '') {
							roadNameField.val(response.roadName);
							roadNameField.prop('disabled', response.roadNameSource === ViiteEnumerations.RoadNameSource.RoadAddressSource.value);
						}
					}
					checkInputs(project);
				});
			}
		}

		updateForm(selected);
		storeOriginalLinksIfNew(selected, getCurrentProject());
		updateFormControls($('#dropDown_0').val(), selected, { markDirty: false });
		disableFormInputs();
		isInitializing = false;
		checkInputs(project);
	};

	return {
		render,
		bindEvents,
		requestClose,
		renderFooter,
		checkInputs,
		updateForm,
		updateFormControls
	};
}