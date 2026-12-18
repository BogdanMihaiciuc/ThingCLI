import * as FS from 'fs';
import * as Path from 'path';
import { TWConfig } from 'bm-thing-transformer';
import { TWDataConfig, TWProjectKind, TWProjectUtilities } from '../Utilities/TWProjectUtilities';
import { TWClient } from '../Utilities/TWClient';
import AdmZip from 'adm-zip';

const [path, bin, command, ...args] = process.argv;

/**
 * Pulls entity files from thingworx into the target folders
 */
export async function pull(): Promise<void> {
    // Load the twconfig file which contains compilation options.
    const twConfig = require(`${process.cwd()}/twconfig.json`) as TWConfig;

    if (args.includes('--xml') === args.includes('--json')) {
        throw new Error('Specify exactly one of --xml or --json.');
    }

    const projects = TWProjectUtilities.projectsWithArguments(args);
    const pullData = args.includes('--data');

    if (twConfig.projectName == '@auto') {
        // In multi-project mode, export each xml-only project
        for (const project of TWProjectUtilities.projects()) {
            // If an array of projects was specified, only build the specified projects
            if (projects && !projects.includes(project.name)) {
                continue;
            }

            if (project.kind == TWProjectKind.XML) {
                for (const projectName of project.projectNames) {
                    await pullProjectToFolder(Path.join(project.path, 'src'), projectName);
                }

                // If the --data flag was specified, also export data files
                if (pullData && project.data.length > 0) {
                    for (const dataConfig of project.data) {
                        await pullDataFile(project.path, dataConfig);
                    }
                }
            }
        };
    }
    else {
        throw new Error('Pull is only supported in multi-project mode.')
    }
}

/**
 * Exports a given ThingWorx project into a local folder
 * @param path Path to where the exported entities are emitted
 * @param projectName Name of the ThingWorx project to export
 */
async function pullProjectToFolder(path: string, projectName: string) {
    process.stdout.write(`\x1b[2m❯\x1b[0m Exporting ${projectName} from ${TWClient.server} to path ${path}`);

    // Details for where the entities are imported into thingworx
    const repositoryName = process.env.THINGWORX_REPO ?? 'SystemRepository';
    const repositoryPath = process.env.THINGWORX_REPO_PATH ?? '/';

    // step 1: ask twx to do a source control export, and get the link to the zip file
    const fileUrl = await TWClient.sourceControlExport(projectName, repositoryName, repositoryPath, projectName, args.includes('--json') ? 'json' : 'xml');
    // step 2: download the file from thingworx
    if (!FS.existsSync("temp")) {
        FS.mkdirSync("temp");
    }
    await TWClient.downloadFile(fileUrl, `temp/${projectName}.zip`);
    // step 3: Unzip the file into the target folder
    const zip = new AdmZip(`temp/${projectName}.zip`);
    // Older servers can ignore exportFormat and return XML. Never overwrite local XML in JSON mode.
    if (args.includes('--json') && zip.getEntries().some(entry => /\.xml$/i.test(entry.entryName))) {
        FS.unlinkSync(`temp/${projectName}.zip`);
        await TWClient.deleteRemoteDirectory(repositoryName, `${repositoryPath}/${projectName}`);
        throw new Error('Received XML for a JSON export. Check server support for exportFormat.');
    }
    // CreateZipArchive can include the repository path ahead of the project folder.
    const prefix = Path.posix.join('/', repositoryPath, projectName).slice(1);
    const nested = args.includes('--json') && zip.getEntries().some(entry => entry.entryName.startsWith(prefix + '/'));
    zip.extractAllTo('temp', true);
    FS.cpSync(Path.join('temp', nested ? prefix : projectName), path, { recursive: true });
    // step 4: cleanup
    FS.rmSync("temp", { recursive: true, force: true })
    await TWClient.deleteRemoteDirectory(repositoryName, `${repositoryPath}/${projectName}`);

    process.stdout.write(`\r\x1b[1;32m✔\x1b[0m Exported ${projectName} from ${TWClient.server} to path ${path} \n`);
}

/**
 * Exports a data file from ThingWorx and saves it to the local project folder.
 * @param projectPath   The root path of the local project folder.
 * @param dataConfig    The data export configuration entry.
 */
async function pullDataFile(projectPath: string, dataConfig: TWDataConfig) {
    const { entityType, entityName, file } = dataConfig;
    process.stdout.write(`\x1b[2m❯\x1b[0m Exporting data ${entityType}/${entityName} from ${TWClient.server}`);

    const localPath = Path.join(projectPath, file);
    TWProjectUtilities.ensurePath(Path.dirname(localPath), Path.dirname(localPath));
    await TWClient.dataExport(entityType, entityName, localPath);

    process.stdout.write(`\r\x1b[1;32m✔\x1b[0m Exported data ${entityType}/${entityName} from ${TWClient.server} to ${localPath} \n`);
}
