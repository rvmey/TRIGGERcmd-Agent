pipeline {
    agent any

    options {
        skipDefaultCheckout()
    }

    stages {

        // Every Linux release is signed, so fail before building if the signing key isn't available.
        // TCMD_GPG_KEY_ID (set in Jenkins' environment) names a secret key in the Jenkins user's GPG keyring.
        stage('check signing key') {
            steps {
                sh '''
                    set -eu
                    if [ -z "${TCMD_GPG_KEY_ID:-}" ]; then
                        echo "TCMD_GPG_KEY_ID is not set.  Set it to the release signing key's ID in Jenkins' environment."
                        exit 1
                    fi
                    if ! gpg --batch --list-secret-keys "$TCMD_GPG_KEY_ID" > /dev/null 2>&1; then
                        echo "No secret key $TCMD_GPG_KEY_ID in the Jenkins user's GPG keyring."
                        exit 1
                    fi
                    echo "Signing with key $TCMD_GPG_KEY_ID"
                    if [ -z "${TCMD_S3_BUCKET:-}" ]; then
                        echo "TCMD_S3_BUCKET is not set.  Set it to the agents bucket name in the job's variables."
                        exit 1
                    fi
                    if [ -z "${TCMD_CLOUDFRONT_ID:-}" ]; then
                        echo "TCMD_CLOUDFRONT_ID is not set.  Set it to the agents CloudFront distribution ID in the job's variables."
                        exit 1
                    fi
                '''
            }
        }

     stage('prepare') {
        steps {
            checkout([
                $class: 'GitSCM',
                braches: [[name: '/master']],
                userRemoteConfigs: [[
                    credentialsId: "jenkins",
                    url: 'git@github.com:rvmey/TRIGGERcmd-Agent.git'
                ]]
            ])
        }
     }

        stage('build ubuntu') {
            agent {
                docker {
                    image 'node:22-bookworm'
                    args '-u root'
                    reuseNode true
                }
            }

            steps {
                sh './ubuntubuild.sh'
            }
        }

        stage('copy rpm and deb artifacts') {
            steps {
                sh '''
                    set -eu
                    rpm_src=$(find ./out/make -type f -name 'triggercmdagent-*-1.x86_64.rpm' | head -n 1)
                    deb_src=$(find ./out/make -type f -name 'triggercmdagent_*_amd64.deb' | head -n 1)

                    [ -n "$rpm_src" ] || { echo "RPM artifact not found"; exit 1; }
                    [ -n "$deb_src" ] || { echo "DEB artifact not found"; exit 1; }

                    cp "$rpm_src" /mnt/nas/TriggerCMD/
                    cp "$deb_src" /mnt/nas/TriggerCMD/

                    cp "$rpm_src" /mnt/nas/TriggerCMD/triggercmdagent-1.0.1.x86_64.rpm
                    cp "$deb_src" /mnt/nas/TriggerCMD/triggercmdagent_1.0.1_amd64.deb
                '''
            }
        }

        // The headless (Node.js only) package is published twice: as triggercmdagent_1.0.1_all.deb, which every
        // build replaces, and as triggercmdagent-headless_<agent version>_all.deb, which is written once and
        // never replaced, so a customer can pin a release and its checksum.  Bump the agent version to publish a
        // new one.
        stage('copy headless deb artifact') {
            steps {
                sh '''
                    set -eu
                    cp ./triggercmdagent_1.0.1_all.deb /mnt/nas/TriggerCMD/

                    agent_version=$(sed -n 's/^ *"version": *"\\([^"]*\\)".*/\\1/p' ubuntupackage.json | head -n 1)
                    [ -n "$agent_version" ] || { echo "Agent version not found in ubuntupackage.json"; exit 1; }
                    headless_name="triggercmdagent-headless_${agent_version}_all.deb"
                    if [ -e "/mnt/nas/TriggerCMD/$headless_name" ]; then
                        echo "$headless_name is already published, so it is left unchanged."
                    else
                        cp ./triggercmdagent_1.0.1_all.deb "/mnt/nas/TriggerCMD/$headless_name"
                        cd /mnt/nas/TriggerCMD
                        sha256sum "$headless_name" > "$headless_name.sha256"
                        gpg --batch --yes --local-user "$TCMD_GPG_KEY_ID" --armor --detach-sign \
                            --output "$headless_name.sha256.asc" "$headless_name.sha256"
                        echo "Published $headless_name"
                    fi
                '''
            }
        }

        // Writes <package>.sha256 next to each Linux package, plus SHA256SUMS for all of them, to upload to
        // agents.triggercmd.com with the packages.  Paths are bare file names so that after downloading,
        // "sha256sum -c <package>.sha256" works in the download folder.
        // SHA256SUMS is also signed as SHA256SUMS.asc with the TCMD_GPG_KEY_ID key.
        stage('linux package checksums') {
            steps {
                sh '''
                    set -eu
                    rpm_name=$(basename "$(find ./out/make -type f -name 'triggercmdagent-*-1.x86_64.rpm' | head -n 1)")
                    deb_name=$(basename "$(find ./out/make -type f -name 'triggercmdagent_*_amd64.deb' | head -n 1)")
                    agent_version=$(sed -n 's/^ *"version": *"\\([^"]*\\)".*/\\1/p' ubuntupackage.json | head -n 1)
                    headless_name="triggercmdagent-headless_${agent_version}_all.deb"

                    cd /mnt/nas/TriggerCMD
                    files="$rpm_name $deb_name triggercmdagent-1.0.1.x86_64.rpm triggercmdagent_1.0.1_amd64.deb triggercmdagent_1.0.1_all.deb"
                    for f in $files; do
                        sha256sum "$f" > "$f.sha256"
                    done
                    sha256sum $files "$headless_name" > SHA256SUMS
                    cat SHA256SUMS

                    gpg --batch --yes --local-user "$TCMD_GPG_KEY_ID" --armor --detach-sign --output SHA256SUMS.asc SHA256SUMS
                    echo "Signed SHA256SUMS with key $TCMD_GPG_KEY_ID"
                '''
            }
        }

        // TCMD_S3_BUCKET and TCMD_CLOUDFRONT_ID are job variables naming the agents bucket (triggercmdagents)
        // and the CloudFront distribution in front of it (E19731ENLC3181).
        stage('upload to S3') {
            steps {
                sh 'sh ./linuxupload.sh'
            }
        }

        // Publishes the headless agent image (linux/amd64 and linux/arm64) to Docker Hub.  The "dockerhub"
        // credential is a username with a Docker Hub access token as its password.
        stage('publish docker image') {
            steps {
                withCredentials([usernamePassword(credentialsId: 'dockerhub',
                                                  usernameVariable: 'DOCKERHUB_USER',
                                                  passwordVariable: 'DOCKERHUB_TOKEN')]) {
                    sh 'sh ./dockerpublish.sh'
                }
            }
        }

        stage('cleanup') {
            agent {
                docker {
                    image 'node:22-bookworm'
                    args '-u root'
                    reuseNode true
                }
            }

            steps {
                sh 'rm -rf ./out && rm -rf ./node_modules'
            }
        }
        
    }
}
