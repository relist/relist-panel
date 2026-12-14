/** Sample Compose texts shared by the Simple editor tests. */

export const FOUR_SPACE = `services:
    web:
        image: nginx
        ports:
            - "80:80"
        restart: always
`;

export const TWO_SPACE_SEQ_INDENTED = `services:
  web:
    image: nginx
    ports:
      - "80:80"
    restart: always
`;

export const TWO_SPACE_SEQ_FLUSH = `services:
  web:
    image: nginx
    ports:
    - "80:80"
    restart: always
`;

export const WITH_COMMENTS = `# top of the file
services:
  # the web tier
  web:
    image: nginx # pinned
    restart: always

  # the worker
  worker:
    image: busybox
`;

export const WITH_ANCHORS = `x-env: &env
  LOG: debug
x-defaults: &defaults
  restart: always
  environment: *env
services:
  web:
    <<: *defaults
    image: nginx
  api:
    image: example/api
    environment: *env
`;

export const BUILD_STRING = `services:
  web:
    build: ./src
`;

export const BUILD_MAP = `services:
  web:
    build:
      context: ./src
      dockerfile: Dockerfile.prod
      target: runtime
`;

export const NETWORKS_LIST = `services:
  web:
    image: nginx
    networks:
      - relist-network
networks:
  relist-network:
    external: true
`;

export const NETWORKS_MAP = `services:
  web:
    image: nginx
    networks:
      relist-network:
        aliases:
          - web-internal
networks:
  relist-network:
    external: true
`;

export const DEPLOY_LIMITS = `services:
  web:
    image: nginx
    deploy:
      resources:
        limits:
          cpus: "0.5"
          memory: 256M
`;

/** Three spacing quirks: space before a comment, a blank-line run, extra flow padding. */
export const UNTIDY = `services:
  a:
    image: nginx   # c



  b: {image: a,  restart: always}
`;

export const CRLF = TWO_SPACE_SEQ_INDENTED.replace(/\n/g, '\r\n');

export const NO_FINAL_NEWLINE = TWO_SPACE_SEQ_INDENTED.replace(/\n$/, '');
