import { DataTable, NodeTableUtils } from './DataTable.js';
import { button } from '@components/button/Button.js';
import { showToast } from '@components/toast/Toast.js';
import { setNodeMenuState } from '@node-menu/NodeMenu.js';
import { setNodeLayerCreateMode, setNodeLayerAttachMode } from '@view/map/layers/NodeLayer.js';
import { renderRoadNumber } from '@node-menu/RoadNameTooltip.js';

let nodeCreateMode = false;
let nodeAttachMode = false;

export function isNodeAttachModeEnabled() {
	return nodeAttachMode;
}

export function setNodeAttachModeEnabled(enabled) {
	const nextValue = Boolean(enabled);
	if (nextValue) setNodeCreateModeEnabled(false);
	if (nodeAttachMode === nextValue) return nodeAttachMode;

	nodeAttachMode = nextValue;
	$('#attachToMapNode').toggleClass('active', nodeAttachMode);
	setNodeLayerAttachMode(nextValue);
	return nodeAttachMode;
}

export function isNodeCreateModeEnabled() {
	return nodeCreateMode;
}

// Allows user to create a new node when clicking on map
export function setNodeCreateModeEnabled(enabled) {
	const nextValue = Boolean(enabled);
	if (nextValue) setNodeAttachModeEnabled(false);
	if (nodeCreateMode === nextValue) return nodeCreateMode;

	nodeCreateMode = nextValue;
	$('#attachToNewNode').toggleClass('active', nodeCreateMode);
	setNodeLayerCreateMode(nextValue);
	return nodeCreateMode;
}

/**
 * NodeDataMenu - Read-only detail panel for searched node and template data.
 * Shows node/junction tables and exposes buttons that continue into editing flows.
 */
export function NodeDataMenu(selectedNodesAndJunctions) {

	const onEditNode = () => {
		const currentNode = selectedNodesAndJunctions.getCurrentNode();
		if (currentNode) {
			setNodeMenuState('editor', 'templates');
		}
	};

	const onBackToSearch = () => {
		selectedNodesAndJunctions.closeTemplates();
		setNodeMenuState('search');
	};

	const onSaveTemplates = () => {
		const currentNode = selectedNodesAndJunctions.getCurrentNode();
		if (currentNode) {
			selectedNodesAndJunctions.saveNode();
		}
	};
	const dataTable = new DataTable();
	const renderDataTable = function (props) {
		return dataTable.setProps(props).render();
	};
	const renderCopyableDate = function (date) {
		return date ? `<button type="button" class="node-template-copy-date" title="Kopioi päivämäärä">${_.escape(String(date))}</button>` : '';
	};

	const getTemplateJunctionRowsInfo = function (junctionTemplates) {
		const rows = _.flatMap(junctionTemplates || [], function (junction) {
			const junctionPointsInfo = NodeTableUtils.getJunctionPointsInfo(junction);

      // Add start date to junction point data
			if (!_.isEmpty(junctionPointsInfo)) {
				return _.map(junctionPointsInfo, function (point) {
					return _.assign({}, point, { startDate: junction.startDate });
				});
			}

			return [{
				id: junction.id,
				roadNumber: junction.roadNumber,
				roadName: junction.roadName,
				track: junction.track,
				roadPartNumber: junction.roadPartNumber,
				addr: junction.addrM,
				beforeAfter: junction.ej || 'E',
				startDate: junction.startDate
			}];
		});

		return _.uniqWith(rows, function (left, right) {
			return left.roadNumber === right.roadNumber &&
          left.track === right.track &&
          left.roadPartNumber === right.roadPartNumber &&
          left.addr === right.addr &&
          left.beforeAfter === right.beforeAfter;
		});
	};

	const getNodePointStartDate = function (nodePoint, junctions) {
		if (nodePoint.startDate || nodePoint.roadStartDate) {
			return nodePoint.startDate || nodePoint.roadStartDate;
		}

		const matchingJunction = _.find(junctions || [], function (junction) {
			return _.some(junction.junctionPoints || [], function (junctionPoint) {
				return (nodePoint.roadwayPointId !== undefined && nodePoint.roadwayPointId === junctionPoint.roadwayPointId) ||
					(nodePoint.roadNumber === junctionPoint.roadNumber &&
					 nodePoint.roadPartNumber === junctionPoint.roadPartNumber &&
					 nodePoint.addrM === junctionPoint.addrM &&
					 nodePoint.track === junctionPoint.track);
			});
		});

		return matchingJunction && matchingJunction.startDate;
	};

	const renderBody = function (templates) {
		const effectiveTemplates = templates || selectedNodesAndJunctions.getCurrentTemplates() || {};
		const safeTemplates = {
			junctions: _.get(effectiveTemplates, 'junctions', []),
			nodePoints: _.get(effectiveTemplates, 'nodePoints', [])
		};
		const templateTables = [];

		const sortedJunctionRows = _.map(_.sortBy(getTemplateJunctionRowsInfo(safeTemplates.junctions), ['roadNumber', 'roadPartNumber', 'track', 'addr', 'beforeAfter']), function (item) {
			return {
				id: item.id,
				className: 'junction-template-static-row',
				cells: [
					renderRoadNumber(item.roadNumber, item.roadName),
					item.track,
					item.roadPartNumber,
					item.addr,
					item.beforeAfter,
					renderCopyableDate(item.startDate)
				]
			};
		});

		if (sortedJunctionRows.length > 0) {
			templateTables.push(renderDataTable({
				title: 'Liittymät',
				headers: ['TIE', 'AJR', 'OSA', 'ET', 'EJ', 'ALKUPVM'],
				rows: sortedJunctionRows
			}));
		}

		const nodePointsWithStartDates = _.map(safeTemplates.nodePoints, function (nodePoint) {
			return _.assign({}, nodePoint, {
				startDate: getNodePointStartDate(nodePoint, safeTemplates.junctions)
			});
		});
		const sortedNodePointRows = _.map(_.sortBy(NodeTableUtils.getNodePointsRowsInfo(nodePointsWithStartDates), ['roadNumber', 'roadPartNumber', 'addr']), function (item) {
			return {
				id: item.id,
				className: 'node-point-template-static-row',
				cells: [
					renderRoadNumber(item.roadNumber, item.roadName),
					item.roadPartNumber,
					item.addr,
					item.beforeAfter,
					renderCopyableDate(item.startDate)
				]
			};
		});

		if (sortedNodePointRows.length > 0) {
			templateTables.push(renderDataTable({
				title: 'Solmukohdat',
				headers: ['TIE', 'OSA', 'ET', 'EJ', 'ALKUPVM'],
				rows: sortedNodePointRows
			}));
		}

		const templateDetailsTable = templateTables.join('');

		return `
        <div class="wrapper read-only node-form-wrapper">
          <div class="form form-horizontal form-dark">
            <div id="node-items-info-content">${templateDetailsTable}</div>
          </div>
        </div>
      `;
	};

	const renderFooter = function () {
		bindEvents();
		const attachToMapNodeClass = isNodeAttachModeEnabled() ? ' active' : '';
		const attachToNewNodeClass = isNodeCreateModeEnabled() ? ' active' : '';
		return `
        <div class="form form-controls node-template-actions">
          ${button({
            id: 'attachToMapNode',
            label: 'Valitse kartalta solmu, johon haluat liittää aihiot',
            className: 'btn-primary btn-block' + attachToMapNodeClass,
            onClick: () => { setNodeAttachModeEnabled(!nodeAttachMode); }
          })}
          ${button({ 
            id: 'attachToNewNode',
            label: 'Luo uusi solmu, johon haluat liittää aihiot',
            className: 'btn-primary btn-block' + attachToNewNodeClass,
            onClick: () => { setNodeCreateModeEnabled(!nodeCreateMode); } // Toggle node creation mode
          })}
          <div class="node-template-actions-split-row">
            ${button({ id: 'btn-edit-node-save', label: 'Tallenna', className: 'btn-primary btn-edit-node-save btn-block', disabled: true, onClick: onSaveTemplates })}
            ${button({ id: 'btn-edit-templates-cancel', label: 'Peruuta', className: 'cancel btn-secondary btn-edit-templates-cancel btn-block', onClick: onBackToSearch })}
          </div>
        </div>
      `;
	};

	const bindEvents = function () {
		const panelElement = $('#menu-container');
		panelElement.off('.nodeDataMenu');
		panelElement.on('click.nodeDataMenu', '.btn-open-node-editor', onEditNode);
		panelElement.on('click.nodeDataMenu', '.btn-node-display-back', onBackToSearch);
		panelElement.on('click.nodeDataMenu', '.node-template-copy-date', async function () {
      await navigator.clipboard.writeText($(this).text());
      showToast('Päivämäärä kopioitu leikepöydälle.', { type: 'success' });
		});
	};

	return {
		renderBody,
		renderFooter
	};
}
