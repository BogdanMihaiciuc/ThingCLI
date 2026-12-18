import type { TWPackageJSON, TWPackageJSONConnectionDetails } from '../Packages/TWPackageJSON';
import * as fs from 'fs';
import * as Path from 'path';

/**
 * The options that may be passed to a thingworx request.
 */
interface TWClientRequestOptions {

    /**
     * The endpoint to invoke
     */
    url: string;

    /**
     * An optional set of HTTP headers to include in addition to the
     * default thingworx headers.
     */
    headers?: Record<string, string>;

    /**
     * An optional text or JSON body to send.
     */
    body?: string | Record<string, any>;

    /**
     * An optional multipart body to send.
     */
    formData?: FormData;
}

/**
 * The interface for an object that contains the response returned from
 * a TWClient request.
 */
interface TWClientResponse {

    /**
     * The response's body.
     */
    body: string;

    /**
     * The response headers.
     */
    headers: Headers;

    /**
     * The status code.
     */
    statusCode?: number;

    /**
     * The status message.
     */
    statusMessage?: string;
}

/**
 * A class that is responsible for performing requests to a thingworx server.
 */
export class TWClient {

    /**
     * The cached package.json contents.
     */
    private static _cachedPackageJSON?: any;

    /**
     * The contents of the project's package.json file.
     */
    private static get _packageJSON() {
        if (this._cachedPackageJSON) return this._cachedPackageJSON;
        this._cachedPackageJSON = require(`${process.cwd()}/package.json`) as TWPackageJSON;
        return this._cachedPackageJSON;
    }

    /**
     * The cached connection details.
     */
    private static _cachedConnectionDetails?: TWPackageJSONConnectionDetails;

    /**
     * The cached header to use for Authentication. 
     * Automatically set when the _cachedConnectionDetails are accessed
     */
    private static _authenticationHeaders?: Record<string, string>;

    /**
     * The connection details to be used.
     */
    private static get _connectionDetails(): TWPackageJSONConnectionDetails {
        // Return the cached connection details if they exist.
        if (this._cachedConnectionDetails) {
            return this._cachedConnectionDetails;
        }

        // Otherwise try to get them from the environment variables, falling back to loading
        // them from package.json if they are not defined in the environment.
        if (!process.env.THINGWORX_SERVER) {
            console.error('The thingworx server is not defined in your environment, defaulting to loading from package.json');
            this._cachedConnectionDetails = {
                thingworxServer: this._packageJSON.thingworxServer,
                thingworxUser: this._packageJSON.thingworxUser,
                thingworxPassword: this._packageJSON.thingworxPassword,
                thingworxAppKey: this._packageJSON.thingworxAppKey
            };
        }
        else {
            this._cachedConnectionDetails = {
                thingworxServer: process.env.THINGWORX_SERVER,
                thingworxUser: process.env.THINGWORX_USER,
                thingworxPassword: process.env.THINGWORX_PASSWORD,
                thingworxAppKey: process.env.THINGWORX_APPKEY
            };
        }

        // Try to authorize using an app key if provided, which is the preferred method
        if (this._connectionDetails.thingworxAppKey) {
            this._authenticationHeaders = { appKey: this._connectionDetails.thingworxAppKey };
        }
        // Otherwise use the username and password combo
        else if (this._connectionDetails.thingworxUser && this._connectionDetails.thingworxPassword) {
            const basicAuth = Buffer.from(this._connectionDetails.thingworxUser + ':' + this._connectionDetails.thingworxPassword).toString('base64');
            this._authenticationHeaders = { Authorization: 'Basic ' + basicAuth };
        }
        else {
            throw new Error('Unable to authorize a request to thingworx because an app key or username/password combo was not provided.');
        }

        return this._cachedConnectionDetails;
    };

    /**
     * Returns the thingworx server.
     */
    static get server(): string | undefined {
        return this._connectionDetails.thingworxServer;
    };

    /**
     * Resets the cached connection details so the next request reloads them from
     * the current process environment or package.json.
     */
    static resetConnection(): void {
        this._cachedConnectionDetails = undefined;
        this._authenticationHeaders = undefined;
    }

    /**
     * Overrides the current ThingWorx connection details for the running process.
     * This is useful for scripts that need to talk to multiple environments in one run.
     * @param details   The connection details to use.
     */
    static setConnectionDetails(details: TWPackageJSONConnectionDetails): void {
        this._cachedConnectionDetails = details;

        if (details.thingworxAppKey) {
            this._authenticationHeaders = {appKey: details.thingworxAppKey};
        }
        else if (details.thingworxUser && details.thingworxPassword) {
            const basicAuth = Buffer.from(details.thingworxUser + ':' + details.thingworxPassword).toString('base64');
            this._authenticationHeaders = {Authorization: 'Basic ' + basicAuth};
        }
        else {
            throw new Error('Unable to authorize a request to thingworx because an app key or username/password combo was not provided.');
        }
    }

    /**
     * Performs a request, returning a promise that resolves with its response.
     * @param options       The requests's options.
     * @returns             A promise that resolves with the response when
     *                      the request finishes.
     */
    private static async _performRequest(options: TWClientRequestOptions, method: 'get' | 'post' = 'post'): Promise<TWClientResponse> {
        const { thingworxServer: host } = this._connectionDetails;

        // Automatically prepend the base thingworx url
        options.url = `${host}/Thingworx/${options.url}`;

        // Automatically add the thingworx specific headers to options
        // options.headers is merged last (before auth) so callers can override defaults like Accept
        const headers = Object.assign({}, {
            'X-XSRF-TOKEN': 'TWX-XSRF-TOKEN-VALUE',
            'X-THINGWORX-SESSION': 'true',
            Accept: 'application/json',
        }, options.headers || {}, this._authenticationHeaders);

        const fetchOptions: RequestInit = { method, headers };

        if (options.body) {
            // If the body is specified as an object, stringify it
            if (typeof options.body == 'object') {
                fetchOptions.body = JSON.stringify(options.body);
            }
            else {
                fetchOptions.body = options.body;
            }
        }
        else if (options.formData) {
            fetchOptions.body = options.formData;
        }

        const response = await fetch(options.url, fetchOptions);

        return {
            body: await response.text(),
            headers: response.headers,
            statusCode: response.status,
            statusMessage: response.statusText,
        };
    }

    /**
     * Deletes the specified extension from the thingworx server.
     * @param name      The name of the extension to remove.
     * @returns         A promise that resolves with the server response when the
     *                  operation finishes.
     */
    static async removeExtension(name: string): Promise<TWClientResponse> {
        return await this._performRequest({
            url: `Subsystems/PlatformSubsystem/Services/DeleteExtensionPackage`,
            headers: {
                'Content-Type': 'application/json'
            },
            body: { packageName: name }
        });
    }

    /**
     * Imports the specified extension package to the thingworx server.
     * @param data      A form data object containing the extension to import.
     * @returns         A promise that resolves with the server response when
     *                  the operation finishes.
     */
    static async importExtension(formData: FormData): Promise<TWClientResponse> {
        return await this._performRequest({
            url: `ExtensionPackageUploader?purpose=import`,
            formData: formData,
        });
    }

    /**
     * Sends a request to the specified endpoint.
     * @param endpoint      The endpoint.
     * @param body          Optional request body.
     * @param method        The HTTP method. Defaults to `post`.
     * @returns             A promise that resolves with the server response when
     *                      the operation finishes.
     */
    static async invokeEndpoint(endpoint: string, body?: string | Record<string, any>, method: 'get' | 'post' = 'post'): Promise<TWClientResponse> {
        return await this._performRequest({
            url: endpoint,
            headers: {
                'Content-Type': 'application/json'
            },
            body,
        }, method);
    }

    /**
     * Retrieves the metadata of the specified entity.
     * @param name          The name of the entity.
     * @param kind          The kind of entity.
     * @returns             A promise that resolves with the server response when
     *                      the operation finishes.
     */
    static async getEntity(name: string, kind: string): Promise<TWClientResponse> {
        const url = `${kind}/${name}${kind == 'Resources' ? '/Metadata' : ''}`;
        return await this._performRequest({ url }, 'get');
    }

    /**
     * Retrieves a list containing the entities that the specified entity depends on.
     * @param name          The name of the entity.
     * @param kind          The kind of entity.
     * @returns             A promise that resolves with the server response when
     *                      the operation finishes.
     */
    static async getEntityDependencies(name: string, kind: string): Promise<TWClientResponse> {
        const url = `${kind}/${name}/Services/GetOutgoingDependencies`;
        return await this._performRequest({
            url,
            headers: {
                'Content-Type': 'application/json'
            }
        });
    }

    /**
     * Retrieves a list containing the entities that are part of the specified project.
     * @param name          The name of the project.
     * @returns             A promise that resolves with the server response when
     *                      the operation finishes.
     */
    static async getProjectEntities(name: string): Promise<TWClientResponse> {
        const url = `Resources/SearchFunctions/Services/SpotlightSearch`;
        return await this._performRequest({
            url,
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                searchExpression: '**',
                withPermissions: false,
                sortBy: 'name',
                isAscending: true,
                searchDescriptions: true,
                aspects: {
                    isSystemObject: false
                },
                projectName: name,
                searchText: ''
            })
        });
    }

    /**
     * Invokes a Thing service with an optional JSON payload.
     * @param thingName      The Thing name.
     * @param serviceName    The service to invoke.
     * @param parameters     Optional service parameters.
     * @returns             The raw ThingWorx response.
     */
    static async invokeThingService(thingName: string, serviceName: string, parameters: Record<string, any> = {}): Promise<TWClientResponse> {
        const response = await this._performRequest({
            url: `Things/${encodeURIComponent(thingName)}/Services/${encodeURIComponent(serviceName)}`,
            headers: {
                'Content-Type': 'application/json'
            },
            body: parameters,
        });

        if (response.statusCode != 200) {
            throw new Error(`Unable to invoke Thing service ${thingName}.${serviceName} because ThingWorx returned ${response.statusCode} (${response.statusMessage}). Body: ${response.body}`);
        }

        return response;
    }

    /**
     * Exports the specified entity into a local XML file using the ThingWorx exporter endpoint.
     * @param entityType    The ThingWorx collection, such as `Users`, `Groups`, or `Things`.
     * @param entityName    The entity name to export.
     * @param localPath     The local path where the exported file should be written.
     */
    static async exportEntity(entityType: string, entityName: string, localPath: string): Promise<void> {
        const {thingworxServer: host} = this._connectionDetails;
        const url = `${host}/Thingworx/Exporter/${entityType}/${encodeURIComponent(entityName)}?repositoryName=&universal=password&exportMatchingModelTags=true`;
        const response = await fetch(url, {
            headers: {
                Accept: 'text/xml',
                ...this._authenticationHeaders,
            }
        });

        if (!response.ok) {
            throw new Error(`Unable to export ${entityType}/${entityName} because ThingWorx returned ${response.status} (${response.statusText}).`);
        }

        fs.writeFileSync(localPath, Buffer.from(await response.arrayBuffer()));
    }

    /**
     * Imports a local entity file using ThingWorx's Importer endpoint.
     * @param filePath      Absolute or relative path to the local file to import.
     */
    static async importEntityFile(filePath: string): Promise<void> {
        const formData = new FormData();
        formData.append('file', new Blob([fs.readFileSync(filePath)], {type: 'text/xml'}), Path.basename(filePath));

        const response = await this._performRequest({
            url: 'Importer?IgnoreBadValueStreamData=false&WithSubsystems=false&overwritePropertyValues=true&purpose=import&usedefaultdataprovider=false',
            headers: {
                Accept: '*/*'
            },
            formData,
        });

        if (response.statusCode != 200) {
            throw new Error(`Unable to import entity file '${filePath}' because ThingWorx returned ${response.statusCode} (${response.statusMessage}). Body: ${response.body}`);
        }
    }

    /**
     * Retrieves the typings file for the specified extension package.
     * @param name          The name of the extension package.
     * @returns             A promise that resolves with the server response when
     *                      the operation finishes.
     */
    static async getExtensionTypes(name: string): Promise<TWClientResponse> {
        const url = `Common/extensions/${name}/ui/@types/index.d.ts`;
        return await this._performRequest({ url }, 'get');
    }

    /**
     * Retrieves the package details of the specified extension package.
     * @param name          The name of the extension package.
     * @returns             A promise that resolves with the server response when
     *                      the operation finishes.
     */
    static async getExtensionPackageDetails(name: string): Promise<TWClientResponse> {
        return await this._performRequest({
            url: 'Subsystems/PlatformSubsystem/Services/GetExtensionPackageDetails',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ packageName: name })
        });
    }

    /**
     * Executes the source control import of a path on the file repository into ThingWorx.
     * @param fileRepository    Name of the ThingWorx FileRepository thing from where the import happens
     * @param path              Path in the `fileRepository` where the entities are.
     * @param projectName       Defaults to `'project'`. The name of the project being imported. 
     *                          This is only used for error reporting if the import fails.
     * @returns                 A promise that resolves with the server response when
     *                          the operation finishes.
     */
    static async sourceControlImport(fileRepository: string, path: string, projectName?: string, format: 'xml' | 'json' = 'xml'): Promise<TWClientResponse> {
        const url = `Resources/SourceControlFunctions/Services/ImportSourceControlledEntities`;

        try {
            const response = await this._performRequest({
                url,
                headers: {
                    'Content-Type': 'application/json'
                },
                body: {
                    repositoryName: fileRepository,
                    path: path,
                    includeDependents: false,
                    overwritePropertyValues: true,
                    useDefaultDataProvider: false,
                    withSubsystems: false,
                    ...(format === 'json' && { importFormat: format }),
                },
            });
            if (response.statusCode != 200) {
                throw new Error(`Got status code ${response.statusCode} (${response.statusMessage}). Body: ${response.body}`);
            }
            return response;
        }
        catch (err) {
            throw new Error(`Error executing source control import for project '${projectName || 'project'}' because: ${err}`);
        }
    }

    /**
     * Uploads a local file into a ThingWorx file repository.
     * @param filePath                  Local path to the folder the file is in.
     * @param fileName                  Name of the file to be uploaded.
     * @param fileRepository            Name of the TWX file repository the file should be uploaded to.
     * @param targetPath                Remote path in the TWX file repository where the file should be stored.
     * @returns                         A promise that resolves with the server response when
     *                                  the operation finishes.
     */
    static async uploadFile(filePath: string, fileName: string, fileRepository: string, targetPath: string): Promise<TWClientResponse> {
        try {
            // load the file from the build folder
            let formData = new FormData();
            formData.append('upload-repository', fileRepository);
            formData.append('upload-path', targetPath);
            formData.append('upload-files', new Blob([fs.readFileSync(Path.join(filePath, fileName))]), fileName);
            formData.append('upload-submit', 'Upload');

            // POST request to the Thingworx FileRepositoryUploader endpoint
            const response = await this._performRequest({ url: 'FileRepositoryUploader', formData });

            if (response.statusCode != 200) {
                throw new Error(`Got status code ${response.statusCode} (${response.statusMessage}). Body: ${response.body}`);
            }
            return response;
        }
        catch (err) {
            throw new Error(`Error uploading file '${filePath}' into repository because: ${err}`);
        }
    }

    /**
     * Performs a unzip operation on a remote file in a ThingWorx file repository
     * @param fileRepository Name of the TWX FileRepository thing
     * @param filePath Remote path to where the zip file is
     * @param targetFolder Remote path to where the file should be extracted
     * @returns A promise that resolves with the server response when
     *                                  the operation finishes.
     */
    static async unzipAndExtractRemote(fileRepository: string, filePath: string, targetFolder: string): Promise<TWClientResponse> {
        const url = `Things/${fileRepository}/Services/ExtractZipArchive`;

        try {
            const response = await this._performRequest({
                url,
                headers: {
                    'Content-Type': 'application/json'
                },
                body: {
                    path: targetFolder,
                    zipFileName: filePath,
                }
            });
            if (response.statusCode != 200) {
                throw new Error(`Got status code ${response.statusCode} (${response.statusMessage}). Body: ${response.body}`);
            }
            return response;
        }
        catch (err) {
            throw new Error(`Error executing remote file unzip because: ${err}`);
        }
    }

    /**
     * Deletes the specified remote folder in a ThingWorx file repository.
     * @param fileRepository    Name of the FileRepository from which the folder should be deleted.
     * @param targetFolder      Remote path to the folder to be deleted.
     * @returns                 A promise that resolves with the server response when
     *                          the operation finishes.
     */
    static async deleteRemoteDirectory(fileRepository: string, targetFolder: string): Promise<TWClientResponse> {
        const url = `Things/${fileRepository}/Services/DeleteFolder`;
        try {
            const response = await this._performRequest({
                url,
                headers: {
                    'Content-Type': 'application/json'
                },
                body: {
                    path: targetFolder,
                },
            });
            if (response.statusCode != 200) {
                throw new Error(`Got status code ${response.statusCode} (${response.statusMessage}). Body: ${response.body}`);
            }
            return response;
        }
        catch (err) {
            throw new Error(`Error executing remote folder delete because: ${err}`);
        }
    }

    /**
     * Deletes the specified remote folder in a ThingWorx file repository.
     * @param fileRepository    Name of the FileRepository from which the folder should be deleted.
     * @param targetFile        Remote path to the folder to be deleted.
     * @returns                 A promise that resolves with the server response when
     *                          the operation finishes.
     */
    static async deleteRemoteFile(fileRepository: string, targetFile: string): Promise<TWClientResponse> {
        const url = `Things/${fileRepository}/Services/DeleteFile`;
        try {
            const response = await this._performRequest({
                url,
                headers: {
                    'Content-Type': 'application/json'
                },
                body: {
                    path: targetFile,
                },
            });
            if (response.statusCode != 200) {
                throw new Error(`Got status code ${response.statusCode} (${response.statusMessage}). Body: ${response.body}`);
            }
            return response;
        }
        catch (err) {
            throw new Error(`Error executing remote folder delete because: ${err}`);
        }
    }

    /**
     * Execute a source control export of the specified project.
     * @param project           The name of the Thingworx project to export.
     * @param fileRepository    Name of the FileRepository where the export will be saved.
     * @param path              Remote path where the files should be exported to.
     * @param name              Name of the folder where the files should be stored.
     * @returns                 A promise that resolves with the URL where the zip containing the exports is found
     *                          when the operation completes.
     */
    static async sourceControlExport(project: string, fileRepository: string, path: string, name: string, format: 'xml' | 'json' = 'xml'): Promise<string> {
        const { thingworxServer: host } = this._connectionDetails;

        try {
            // Do a ExportToSourceControl to export the project
            const exportResponse = await this._performRequest({
                url: 'Resources/SourceControlFunctions/Services/ExportSourceControlledEntities',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: {
                    projectName: project,
                    repositoryName: fileRepository,
                    path: path,
                    name: name,
                    exportMatchingModelTags: true,
                    ...(format === 'json' && { exportFormat: format }),
                    includeDependents: false,
                },
            });

            if (exportResponse.statusCode != 200) {
                throw new Error(`Got status code ${exportResponse.statusCode} (${exportResponse.statusMessage}). Body: ${exportResponse.body}`);
            }

            // Create a zip from the folder that was exported
            await this._performRequest({
                url: `Things/${fileRepository}/Services/CreateZipArchive`,
                headers: {
                    'Content-Type': 'application/json'
                }, 
                body: {
                    newFileName: project + ".zip",
                    path: path,
                    files: path + "/" + project + "/",
                },
            });

            return `${host}/Thingworx/FileRepositories/${fileRepository}/${path}/${project}.zip`;
        }
        catch (err) {
            throw new Error(`Error executing source control export for project '${project}' because: ${err}`);
        }
    }

    /**
     * Downloads a remote file into the specified path.
     * @param fileUrl           Path to the file to download.
     * @param targetPath        Local path to where the file should be saved.
     * @returns                 A promise that resolves when the file has been written to the specified path.
     */
    static async downloadFile(fileUrl: string, targetPath: string): Promise<void> {
        const response = await fetch(fileUrl, { headers: this._authenticationHeaders });
        fs.writeFileSync(targetPath, Buffer.from(await (await response.blob()).arrayBuffer()));
    }

    /**
     * Exports data from a ThingWorx entity to a local file via the DataExporter endpoint.
     * The export is asynchronous — this method polls the file repository until the export completes (signalled by a `.chk` file), then downloads the result and cleans up.
     * @param entityType    The entity type (e.g. "DataTables").
     * @param entityName    The name of the entity whose data should be exported.
     * @param localPath     Absolute local path where the downloaded file should be written.
     * @returns             A promise that resolves when the file has been written locally.
     */
    static async dataExport(entityType: string, entityName: string, localPath: string): Promise<void> {
        const repositoryName = process.env.THINGWORX_REPO ?? 'SystemRepository';
        const exportPath = `/${entityName}`;
        const { thingworxServer: host } = this._connectionDetails;

        try {
            // Step 1: Trigger the async export into the file repository
            const exportResponse = await this._performRequest({
                url: `DataExporter/${entityType}/${entityName}?exportMatchingModelTags=true&path=${encodeURIComponent(exportPath)}&repositoryName=${encodeURIComponent(repositoryName)}&universal=`,
                headers: { Accept: 'application/octet-stream' },
            }, 'get');

            if (exportResponse.statusCode != 200) {
                throw new Error(`Got status code ${exportResponse.statusCode} (${exportResponse.statusMessage}). Body: ${exportResponse.body}`);
            }

            const startTime = Date.now();
            const deadline = startTime + 60_000;
            const elapsed = () => `${((Date.now() - startTime) / 1000).toFixed(1)}s`;
            const status = (msg: string) => process.stdout.write(`\r\x1b[2m❯\x1b[0m Exporting data ${entityType}/${entityName}: ${msg}`);

            // Step 2: Poll GetDataExportListing until the timestamped export folder appears.
            // This service lists the export directories created by DataExporter for a given path.
            let timestampFolder: string | undefined;

            while (Date.now() < deadline) {
                const listResponse = await this._performRequest({
                    url: `Things/${repositoryName}/Services/GetDataExportListing`,
                    headers: { 'Content-Type': 'application/json' },
                    body: { path: entityName },
                });

                if (listResponse.statusCode == 200) {
                    const rows: any[] = JSON.parse(listResponse.body)?.rows ?? [];
                    if (rows.length > 0) {
                        timestampFolder = rows[0].name;
                        break;
                    }
                }

                status(`waiting for export to start... (${elapsed()})`);
                await new Promise(r => setTimeout(r, 500));
            }

            if (!timestampFolder) {
                throw new Error('Timed out waiting for the export folder to appear in the repository');
            }

            // Step 3: Poll GetFileListingWithLinks at the deep data folder until the .chk
            // sentinel file appears, indicating the export has finished writing.
            const dataFolderPath = `${exportPath}/${timestampFolder}/${entityType}/${entityName}`;
            let exportComplete = false;

            while (Date.now() < deadline) {
                const listResponse = await this._performRequest({
                    url: `Things/${repositoryName}/Services/GetFileListingWithLinks`,
                    headers: { 'Content-Type': 'application/json' },
                    body: { path: dataFolderPath },
                });

                if (listResponse.statusCode == 200) {
                    const rows: any[] = JSON.parse(listResponse.body)?.rows ?? [];
                    if (rows.some((r: any) => String(r.name).endsWith('.chk'))) {
                        exportComplete = true;
                        break;
                    }
                }

                status(`waiting for export to complete... (${elapsed()})`);
                await new Promise(r => setTimeout(r, 500));
            }

            if (!exportComplete) {
                throw new Error('Timed out waiting for the export to complete');
            }

            // Step 4: Download the exported data file
            const downloadUrl = `${host}/Thingworx/FileRepositories/${repositoryName}${dataFolderPath}/data-0.twx`;
            await this.downloadFile(downloadUrl, localPath);

            // Step 5: Clean up the remote export folder
            await this.deleteRemoteDirectory(repositoryName, exportPath);
        }
        catch (err) {
            throw new Error(`Error exporting data for '${entityType}/${entityName}' because: ${err}`);
        }
    }

    /**
     * Imports a data file into ThingWorx using the DataImporter endpoint.
     * @param fileBuffer    The contents of the file to import.
     * @param filePath      Local path to the folder the file is in.
     * @param fileName      The name of the file to import.
     * @returns             A promise that resolves when the operation completes.
     */
    static async dataImport(filePath: string, fileName: string): Promise<void> {
        try {
            const formData = new FormData();
            formData.append('file', new Blob([fs.readFileSync(Path.join(filePath, fileName))]), fileName);

            const response = await this._performRequest({
                url: `DataImporter?purpose=import&overwritePropertyValues=true&IgnoreBadValueStreamData=false&WithSubsystems=false&usedefaultdataprovider=false`,
                formData,
            });

            if (response.statusCode != 200) {
                throw new Error(`Got status code ${response.statusCode} (${response.statusMessage}). Body: ${response.body}`);
            }
        }
        catch (err) {
            throw new Error(`Error importing data file '${fileName}' because: ${err}`);
        }
    }
}
