import {createRoot} from 'react-dom/client';
import './preview.css';
import WorkbenchPreview from './WorkbenchPreview.jsx';

const root = createRoot(document.getElementById('root'));
root.render(<WorkbenchPreview />);

